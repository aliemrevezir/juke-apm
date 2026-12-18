import { describe, expect, it } from 'vitest';
import { apmBands, bucketOf, byHour, bySessionPosition, byWeekday, hourHighlights, mainChampion, MIN_SAMPLE, splitSessions, winLossApm } from './insights';
import type { MatchSummary } from '../types';

/** Yerel saatle tarih: testler makinenin saat diliminden bağımsız kalsın. 2026-12-14 bir Pazartesi. */
function at(day: number, hour: number, minute = 0): string {
  return new Date(2026, 11, day, hour, minute).toISOString();
}

let seq = 0;
function m(over: Partial<MatchSummary> = {}): MatchSummary {
  seq++;
  return {
    id: `m${seq}`,
    startedAt: at(14, 20),
    durationSec: 1800,
    source: 'auto',
    champion: 'Ahri',
    gameMode: 'CLASSIC',
    result: 'Win',
    kda: '1/1/1',
    apmAvg: 150,
    apmPeak60: 200,
    eapmAvg: 130,
    cpsAvg: 1,
    cpsPeak1: 5,
    totalActions: 4500,
    ...over
  };
}

describe('bucketOf', () => {
  it('kazanma oranını yalnızca sonucu bilinen maçlardan hesaplar', () => {
    const b = bucketOf([m({ result: 'Win', apmAvg: 100 }), m({ result: 'Lose', apmAvg: 200 }), m({ result: null, apmAvg: 150 })]);
    expect(b).toEqual({ games: 3, decided: 2, wins: 1, winRate: 50, apmAvg: 150, reliable: false });
  });

  it('boş liste', () => {
    expect(bucketOf([])).toEqual({ games: 0, decided: 0, wins: 0, winRate: null, apmAvg: null, reliable: false });
  });

  it(`${MIN_SAMPLE} sonuçlu maçta güvenilir olur`, () => {
    expect(bucketOf(Array.from({ length: MIN_SAMPLE }, () => m())).reliable).toBe(true);
  });
});

describe('byHour / byWeekday', () => {
  it('yerel saate göre 24 dilim', () => {
    const hours = byHour([m({ startedAt: at(14, 23) }), m({ startedAt: at(15, 23, 40), result: 'Lose' }), m({ startedAt: at(14, 0, 5) })]);
    expect(hours).toHaveLength(24);
    expect(hours[23]).toMatchObject({ hour: 23, games: 2, winRate: 50 });
    expect(hours[0]).toMatchObject({ hour: 0, games: 1, winRate: 100 });
    expect(hours[12].games).toBe(0);
  });

  it('günler Pazartesiden başlar', () => {
    const days = byWeekday([m({ startedAt: at(14, 20) }), m({ startedAt: at(20, 20) }), m({ startedAt: at(19, 20) })]);
    expect(days).toHaveLength(7);
    expect(days[0]).toMatchObject({ weekday: 0, games: 1 }); // Pazartesi 14 Aralık
    expect(days[5]).toMatchObject({ weekday: 5, games: 1 }); // Cumartesi 19 Aralık
    expect(days[6]).toMatchObject({ weekday: 6, games: 1 }); // Pazar 20 Aralık
  });
});

describe('hourHighlights', () => {
  it('en iyi ve en kötü saati yalnızca güvenilir dilimlerden seçer', () => {
    const list = [
      ...Array.from({ length: 5 }, (_, i) => m({ startedAt: at(14 + i, 19), result: i < 4 ? 'Win' : 'Lose' })), // 19:00 %80
      ...Array.from({ length: 6 }, (_, i) => m({ startedAt: at(14 + i, 23), result: i < 2 ? 'Win' : 'Lose' })), // 23:00 %33.3
      m({ startedAt: at(14, 15), result: 'Win' }), // 15:00 %100 ama tek maç
      m({ startedAt: at(15, 2), result: 'Lose' }),
      m({ startedAt: at(16, 3), result: 'Win' })
    ];
    const h = hourHighlights(list);
    expect(h.peakHour).toBe(23);
    expect(h.bestHour).toMatchObject({ hour: 19, winRate: 80 });
    expect(h.worstHour).toMatchObject({ hour: 23, winRate: 33.3 });
    expect(h.lateNight).toMatchObject({ games: 2, winRate: 50 });
  });

  it('tek güvenilir saat varsa worstHour null', () => {
    const h = hourHighlights(Array.from({ length: 5 }, () => m()));
    expect(h.bestHour?.hour).toBe(20);
    expect(h.worstHour).toBeNull();
  });

  it('hafta sonu payı', () => {
    expect(hourHighlights([m({ startedAt: at(19, 20) }), m({ startedAt: at(20, 20) }), m({ startedAt: at(14, 20) }), m({ startedAt: at(15, 20) })]).weekendShare).toBe(50);
  });

  it('boş liste', () => {
    const h = hourHighlights([]);
    expect(h).toMatchObject({ peakHour: null, bestHour: null, worstHour: null, weekendShare: 0 });
  });
});

describe('apmBands', () => {
  it('APM sırasına göre çeyreklere böler', () => {
    const list = [100, 110, 120, 130, 140, 150, 160, 170].map((apm, i) => m({ apmAvg: apm, result: i >= 4 ? 'Win' : 'Lose' }));
    const bands = apmBands(list);
    expect(bands.map((b) => [b.min, b.max])).toEqual([[100, 110], [120, 130], [140, 150], [160, 170]]);
    expect(bands.map((b) => b.winRate)).toEqual([0, 0, 100, 100]);
  });

  it('az maçta boş dilim üretmez', () => {
    expect(apmBands([m({ apmAvg: 90 }), m({ apmAvg: 200 })])).toHaveLength(2);
    expect(apmBands([])).toEqual([]);
  });
});

describe('winLossApm', () => {
  it('kazanılan ve kaybedilen maç APM ortalamaları', () => {
    expect(winLossApm([m({ result: 'Win', apmAvg: 200 }), m({ result: 'Win', apmAvg: 180 }), m({ result: 'Lose', apmAvg: 150 }), m({ result: null, apmAvg: 999 })])).toEqual({ win: 190, lose: 150, winGames: 2, loseGames: 1 });
  });
});

describe('splitSessions / bySessionPosition', () => {
  it('45 dakikadan uzun ara yeni oturum başlatır', () => {
    // 20:00 (30 dk) → 20:40 aynı oturum (10 dk ara) → 22:00 yeni oturum (50 dk ara)
    const s = splitSessions([m({ startedAt: at(14, 22) }), m({ startedAt: at(14, 20) }), m({ startedAt: at(14, 20, 40) })]);
    expect(s.map((x) => x.length)).toEqual([2, 1]);
    expect(s[0][0].startedAt).toBe(at(14, 20));
  });

  it('3. ve sonraki maçlar tek dilimde toplanır', () => {
    const session = (day: number, results: Array<'Win' | 'Lose'>) => results.map((r, i) => m({ startedAt: at(day, 18 + i), result: r }));
    const list = [...session(14, ['Win', 'Win', 'Lose', 'Lose']), ...session(15, ['Win', 'Lose', 'Lose']), ...session(16, ['Lose'])];
    const s = bySessionPosition(list);
    expect(s.sessions).toBe(3);
    expect(s.avgGames).toBe(2.7);
    expect(s.positions.map((p) => [p.pos, p.games, p.winRate])).toEqual([
      [1, 3, 66.7],
      [2, 2, 50],
      [3, 3, 0]
    ]);
  });
});

describe('mainChampion', () => {
  it('en çok oynanan şampiyon, biriken kazanma oranı ve en iyi maç', () => {
    const list = [
      m({ champion: 'Syndra', startedAt: at(14, 20), result: 'Win', apmAvg: 150 }),
      m({ champion: 'Syndra', startedAt: at(15, 20), result: 'Lose', apmAvg: 210, kda: '12/3/8' }),
      m({ champion: 'Syndra', startedAt: at(16, 20), result: null, apmAvg: 160 }),
      m({ champion: 'Ahri', startedAt: at(17, 20) }),
      m({ champion: null, source: 'manual', result: null })
    ];
    const c = mainChampion(list)!;
    expect(c.champion).toBe('Syndra');
    expect(c.games).toBe(3);
    expect(c.share).toBe(60);
    expect(c.since).toBe(at(14, 20));
    expect(c.winRate).toBe(50);
    expect(c.series).toEqual([
      { n: 1, winRate: 100, apm: 150 },
      { n: 2, winRate: 50, apm: 210 },
      { n: 3, winRate: 50, apm: 160 }
    ]);
    expect(c.best).toMatchObject({ kda: '12/3/8', apm: 210, result: 'Lose' });
    expect(c.firstHalfWr).toBeNull();
  });

  it('eşitlikte en yeni oynanan kazanır', () => {
    expect(mainChampion([m({ champion: 'Ahri', startedAt: at(14, 20) }), m({ champion: 'Lux', startedAt: at(15, 20) })])!.champion).toBe('Lux');
  });

  it('şampiyon yoksa null', () => {
    expect(mainChampion([m({ champion: null })])).toBeNull();
    expect(mainChampion([])).toBeNull();
  });
});
