import { describe, expect, it } from 'vitest';
import type { MatchRecord } from '@shared/types';
import { expectedGameLengthSec, expectedGameStartMs, resultFromEog, resultFromHistory } from './result';

/** Kai'Sa maçına benzer kayıt: kayıt 23:47:50'de başladı, oyun saati o an 12 sn'ydi, 1406 sn sürdü */
const rec = (over: Partial<MatchRecord> = {}): MatchRecord =>
  ({
    id: 't',
    startedAt: '2026-11-03T23:47:50.027Z',
    endedAt: '2026-11-04T00:11:16.027Z',
    durationSec: 1406,
    source: 'auto',
    gameTimeAtStart: 12,
    game: { gameMode: 'CLASSIC', mapName: 'Map11', gameTime: 1418, riotId: 'A#1', champion: 'Kaisa', team: 'CHAOS', level: 15, kills: 2, deaths: 9, assists: 9, creepScore: 150, result: null, players: [], events: [] },
    totals: { actions: 0, keys: 0, clicks: 0, effective: 0 },
    clicks: { left: 0, right: 0, middle: 0, other: 0 },
    apm: { avg: 0, peak60: 0, peak10: 0, effAvg: 0, effPeak60: 0 },
    cps: { avg: 0, peak1: 0, peak5: 0 },
    perSecondActions: [],
    perSecondClicks: [],
    keyCounts: {},
    appVersion: '0',
    ...over
  }) as MatchRecord;

const startMs = Date.parse('2026-11-03T23:47:50.027Z') - 12_000;
const endMs = Date.parse('2026-11-04T00:11:16.027Z');

describe('beklenen değerler', () => {
  it('tam maç süresi = kayıt süresi + başlangıçtaki oyun saati', () => {
    expect(expectedGameLengthSec(rec())).toBe(1418);
    expect(expectedGameStartMs(rec())).toBe(startMs);
  });
});

describe('resultFromEog', () => {
  const eog = (over: object = {}) => ({
    gameId: 777,
    gameLength: 1425,
    localPlayer: { teamId: 200, summonerName: 'A' },
    teams: [
      { teamId: 100, isWinningTeam: true },
      { teamId: 200, isWinningTeam: false }
    ],
    ...over
  });

  it('takım ve süre tutuyorsa takımın sonucunu verir', () => {
    expect(resultFromEog(eog(), rec(), endMs + 30_000)).toEqual({ result: 'Lose', source: 'lcu-eog', gameId: 777 });
    expect(resultFromEog(eog({ teams: [{ teamId: 200, isWinningTeam: true }] }), rec(), endMs)?.result).toBe('Win');
  });

  it('takım uyuşmazsa ya da süre çok farklıysa null', () => {
    expect(resultFromEog(eog({ localPlayer: { teamId: 100 } }), rec(), endMs)).toBeNull();
    expect(resultFromEog(eog({ gameLength: 900 }), rec(), endMs)).toBeNull();
  });

  it('süre yoksa yalnızca taze kayıtta kabul eder; sonuç alanı yoksa null', () => {
    const noLen = eog({ gameLength: undefined });
    expect(resultFromEog(noLen, rec(), endMs + 60_000)?.result).toBe('Lose');
    expect(resultFromEog(noLen, rec(), endMs + 20 * 60_000)).toBeNull();
    expect(resultFromEog(eog({ teams: [] }), rec(), endMs)).toBeNull();
    expect(resultFromEog(eog({ teams: [], localPlayer: { teamId: 200, stats: { WIN: 1 } } }), rec(), endMs)?.result).toBe('Win');
    expect(resultFromEog(null, rec(), endMs)).toBeNull();
    expect(resultFromEog({ gameLength: 1418 }, rec(), endMs)).toBeNull();
  });

  it('takımı bilinmeyen kayıt (manuel) süre tutuyorsa yine eşleşir', () => {
    const r = rec();
    r.game = { ...r.game!, team: '' };
    expect(resultFromEog(eog(), r, endMs)?.result).toBe('Lose');
  });
});

describe('resultFromHistory', () => {
  const game = (over: object = {}) => ({
    gameId: 555,
    gameCreation: startMs - 70_000, // yükleme ekranı 70 sn
    gameDuration: 1430,
    participants: [{ teamId: 200, stats: { win: true } }],
    ...over
  });
  const hist = (...games: object[]) => ({ games: { games } });

  it('zaman penceresi ve süre tutan maçın sonucunu verir', () => {
    expect(resultFromHistory(hist(game()), rec())).toEqual({ result: 'Win', source: 'lcu-history', gameId: 555 });
  });

  it('başka günün maçını ya da süresi tutmayanı atlar, listede doğru olanı bulur', () => {
    const old = game({ gameId: 1, gameCreation: startMs - 3 * 3600_000, participants: [{ teamId: 200, stats: { win: false } }] });
    const wrongLen = game({ gameId: 2, gameDuration: 600 });
    expect(resultFromHistory(hist(old, wrongLen, game()), rec())?.gameId).toBe(555);
    expect(resultFromHistory(hist(old, wrongLen), rec())).toBeNull();
  });

  it('oyun kayıttan çok sonra oluşturulmuşsa eşleşmez', () => {
    expect(resultFromHistory(hist(game({ gameCreation: startMs + 5 * 60_000 })), rec())).toBeNull();
  });

  it('süre ms gelirse saniyeye çevirir', () => {
    expect(resultFromHistory(hist(game({ gameDuration: 1_430_000 })), rec())?.result).toBe('Win');
  });

  it('birden çok katılımcı varsa kendi takımına bakar; takım uyuşmazsa null', () => {
    const multi = game({
      participants: [
        { teamId: 100, stats: { win: false } },
        { teamId: 200, stats: { win: true } }
      ]
    });
    expect(resultFromHistory(hist(multi), rec())?.result).toBe('Win');
    expect(resultFromHistory(hist(game({ participants: [{ teamId: 100, stats: { win: false } }] })), rec())).toBeNull();
  });

  it('düz dizi ya da boş/bozuk gövde', () => {
    expect(resultFromHistory({ games: [game()] }, rec())?.result).toBe('Win');
    expect(resultFromHistory(null, rec())).toBeNull();
    expect(resultFromHistory({ games: {} }, rec())).toBeNull();
    expect(resultFromHistory(hist(game({ participants: [{ teamId: 200 }] })), rec())).toBeNull();
  });
});
