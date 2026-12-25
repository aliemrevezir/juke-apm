import { describe, expect, it } from 'vitest';
import type { GameInfo, MatchRecord } from './types';
import { buildShareCard, shareCardEventProps, shareCardFileName, slugify } from './shareCard';
import { setLang } from './i18n';

function game(over: Partial<GameInfo> = {}): GameInfo {
  return {
    gameMode: 'ARAM',
    mapName: 'Map12',
    gameTime: 1661,
    riotId: 'Gizli#TR1',
    champion: "Kai'Sa",
    team: 'ORDER',
    level: 18,
    kills: 8,
    deaths: 2,
    assists: 11,
    creepScore: 40,
    result: 'Win',
    players: [{ name: 'Gizli#TR1', champion: "Kai'Sa", team: 'ORDER' }],
    events: [],
    ...over
  };
}

function rec(over: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'm1',
    startedAt: new Date(2026, 11, 2, 21, 30).toISOString(),
    endedAt: new Date(2026, 11, 2, 21, 58).toISOString(),
    durationSec: 1661,
    source: 'auto',
    game: game(),
    gameTimeAtStart: 0,
    totals: { actions: 5000, keys: 2500, clicks: 2500, effective: 4500 },
    clicks: { left: 500, right: 2000, middle: 0, other: 0 },
    apm: { avg: 182.6, peak60: 311.2, peak10: 400, effAvg: 160, effPeak60: 280 },
    cps: { avg: 1.53, peak1: 9, peak5: 6 },
    perSecondActions: [],
    perSecondClicks: [],
    keyCounts: {},
    appVersion: '0.1.0',
    ...over
  };
}

describe('shareCard', () => {
  it('metrikleri yuvarlar, KDA, sonuç, süre ve modu doldurur', () => {
    const d = buildShareCard(rec());
    expect(d).toMatchObject({
      title: "Kai'Sa",
      champion: "Kai'Sa",
      apmAvg: 183,
      apmPeak: 311,
      cpsAvg: 1.5,
      cpsPeak: 9,
      kda: '8/2/11',
      result: 'Win',
      resultLabel: 'Win',
      duration: '27:41',
      mode: 'ARAM',
      date: 'Dec 2, 2026',
      brand: 'Juke APM',
      site: 'jukelab.app',
      fileName: 'juke-apm-kaisa-2026-12-02.png'
    });
  });

  it('manuel oturumda oyun bilgisi yok', () => {
    const d = buildShareCard(rec({ game: null, source: 'manual' }));
    expect(d.title).toBe('Manual session');
    expect(d.champion).toBeNull();
    expect(d.kda).toBeNull();
    expect(d.result).toBeNull();
    expect(d.mode).toBeNull();
    expect(d.fileName).toBe('juke-apm-manual-2026-12-02.png');
  });

  it('mağlubiyet ve bilinmeyen sonuç', () => {
    expect(buildShareCard(rec({ game: game({ result: 'Lose' }) })).resultLabel).toBe('Loss');
    expect(buildShareCard(rec({ game: game({ result: null }) })).result).toBeNull();
  });

  it('Türkçe seçiliyken metinler ve tarih Türkçe', () => {
    setLang('tr');
    try {
      const d = buildShareCard(rec());
      expect(d.resultLabel).toBe('Galibiyet');
      expect(d.date).toBe('2 Ara 2026');
      expect(buildShareCard(rec({ game: null, source: 'manual' })).fileName).toBe('juke-apm-manuel-2026-12-02.png');
    } finally {
      setLang('en');
    }
  });

  it('oyun ya da yayıncı adı içeren metni karta koymaz', () => {
    const d = buildShareCard(rec({ game: game({ gameMode: 'LoL Event', champion: 'Riot Bot' }) }));
    expect(d.mode).toBeNull();
    expect(d.champion).toBeNull();
    const text = JSON.stringify(buildShareCard(rec()));
    expect(text).not.toMatch(/league of legends|\blol\b|riot/i);
  });

  it('dosya adı: Türkçe karakter, boşluk, nokta, &', () => {
    expect(slugify('Dr. Mundo')).toBe('dr-mundo');
    expect(slugify('Nunu & Willump')).toBe('nunu-willump');
    expect(slugify('Şıkğüö Çİ')).toBe('sikguo-ci');
    expect(slugify('***')).toBe('match');
    expect(shareCardFileName('Bel’Veth', new Date(2026, 0, 5))).toBe('juke-apm-belveth-2026-01-05.png');
  });

  it('olay özellikleri kişisel bilgi taşımaz', () => {
    const p = shareCardEventProps(rec());
    expect(p).toEqual({ champion: "Kai'Sa", apm_avg: 183, apm_peak: 311 });
    expect(JSON.stringify(p)).not.toContain('Gizli');
  });
});
