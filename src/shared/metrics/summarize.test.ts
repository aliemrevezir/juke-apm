import { describe, expect, it } from 'vitest';
import { aggregateByChampion, eventMarkers, formatDuration, keyDistribution, lolKeyGrid, overall, perMinuteSeries, periodStats, rollingApmSeries, toSummary, trendByDay } from './summarize';
import type { MatchRecord, MatchSummary } from '../types';

const base: MatchRecord = {
  id: 'x',
  startedAt: '2026-11-04T01:00:00.000Z',
  endedAt: '2026-11-04T01:02:00.000Z',
  durationSec: 120,
  source: 'auto',
  game: { gameMode: 'CLASSIC', mapName: 'Map11', gameTime: 1500, riotId: 'A#1', champion: 'Ahri', team: 'ORDER', level: 18, kills: 5, deaths: 2, assists: 7, creepScore: 200, result: 'Win', players: [], events: [{ t: 5, kind: 'start' }, { t: 40, kind: 'kill' }, { t: 100, kind: 'death' }, { t: 500, kind: 'assist' }] },
  gameTimeAtStart: 10,
  totals: { actions: 180, keys: 100, clicks: 80, effective: 150 },
  clicks: { left: 20, right: 60, middle: 0, other: 0 },
  apm: { avg: 90, peak60: 140, peak10: 200, effAvg: 75, effPeak60: 120 },
  cps: { avg: 0.67, peak1: 7, peak5: 4 },
  perSecondActions: [...Array(60).fill(1), ...Array(60).fill(2)],
  perSecondClicks: [...Array(60).fill(0), ...Array(60).fill(1)],
  keyCounts: { Q: 40, W: 30, E: 20, R: 10 },
  appVersion: '0.1.0'
};

describe('summarize', () => {
  it('toSummary', () => {
    const s = toSummary(base);
    expect(s.champion).toBe('Ahri');
    expect(s.kda).toBe('5/2/7');
    expect(s.result).toBe('Win');
  });

  it('perMinuteSeries dakika bazında APM/CPS', () => {
    const pts = perMinuteSeries(base);
    expect(pts).toHaveLength(2);
    expect(pts[0]).toEqual({ minute: 1, apm: 60, cps: 0, clicks: 0 });
    expect(pts[1]).toEqual({ minute: 2, apm: 120, cps: 1, clicks: 60 });
  });

  it('perMinuteSeries kısmi son dakikayı ölçekler', () => {
    const pts = perMinuteSeries({ perSecondActions: Array(30).fill(1), perSecondClicks: Array(30).fill(0) });
    expect(pts[0].apm).toBe(60);
  });

  it('rollingApmSeries ilk saniyelerde pencereyi kısaltır', () => {
    const s = rollingApmSeries(Array(120).fill(1), 60);
    expect(s[0]).toEqual({ t: 0, apm: 60 });
    expect(s.at(-1)).toEqual({ t: 119, apm: 60 });
  });

  it('keyDistribution yüzdeler ve sıralama', () => {
    const d = keyDistribution(base.keyCounts);
    expect(d[0]).toEqual({ key: 'Q', count: 40, pct: 40 });
    expect(d.at(-1)).toEqual({ key: 'R', count: 10, pct: 10 });
    expect(lolKeyGrid(base.keyCounts)[0].key).toBe('Q');
    expect(lolKeyGrid({}).every((k) => k.count === 0)).toBe(true);
  });

  it('şampiyon ve gün toplamları, genel', () => {
    const list: MatchSummary[] = [
      toSummary(base),
      { ...toSummary(base), id: 'y', apmAvg: 110, cpsAvg: 1, result: 'Lose', startedAt: '2026-11-05T10:00:00.000Z' },
      { ...toSummary(base), id: 'z', champion: null, source: 'manual', result: null, apmAvg: 50, cpsAvg: 0.5 }
    ];
    const byChamp = aggregateByChampion(list);
    expect(byChamp[0]).toMatchObject({ champion: 'Ahri', games: 2, apmAvg: 100, wins: 1, losses: 1 });
    expect(byChamp[1].champion).toBe('Manual');
    const days = trendByDay(list);
    expect(days).toHaveLength(2);
    expect(days[0].games).toBe(2);
    const o = overall(list);
    expect(o.games).toBe(3);
    expect(o.winRate).toBe(50);
    expect(o.apmBest).toBe(140);
    expect(overall([]).winRate).toBeNull();
  });

  it('periodStats kısa maçta üç dilim, uzun maçta ilk/orta/son 5 dk', () => {
    const short = periodStats(base);
    expect(short.map((p) => p.label)).toEqual(['Start', 'Middle', 'End']);
    expect(short[0]).toMatchObject({ fromSec: 0, toSec: 40, apm: 60 });
    expect(short[2].apm).toBe(120);
    const long = periodStats({ perSecondActions: Array(900).fill(2), perSecondClicks: Array(900).fill(1) });
    expect(long.map((p) => p.label)).toEqual(['First 5 min', 'Mid game', 'Last 5 min']);
    expect(long[1]).toMatchObject({ fromSec: 300, toSec: 600, apm: 120, cps: 1 });
    expect(periodStats({ perSecondActions: [], perSecondClicks: [] })).toEqual([]);
  });

  it('eventMarkers oyun saniyesini oturum saniyesine çevirir ve aralık dışını atar', () => {
    expect(eventMarkers(base)).toEqual([
      { t: 30, kind: 'kill' },
      { t: 90, kind: 'death' }
    ]);
    expect(eventMarkers({ ...base, game: null })).toEqual([]);
  });

  it('formatDuration', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
});
