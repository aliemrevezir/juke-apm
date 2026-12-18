import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../log', () => ({ log: () => undefined }));

import type { MatchRecord, MatchSummary } from '@shared/types';
import { toSummary } from '@shared/metrics/summarize';
import { EOG_PATH, HISTORY_PATH, RETRY_DELAYS_MS, ResultResolver } from './resolver';
import type { LcuCredentials } from './lockfile';

const T0 = Date.parse('2026-11-04T00:11:16.027Z'); // kayıt bitişi

const makeRec = (over: Partial<MatchRecord> = {}): MatchRecord =>
  ({
    id: 'm1',
    startedAt: '2026-11-03T23:47:50.027Z',
    endedAt: '2026-11-04T00:11:16.027Z',
    durationSec: 1406,
    source: 'auto',
    gameTimeAtStart: 12,
    game: { gameMode: 'CLASSIC', mapName: 'Map11', gameTime: 1418, riotId: 'A#1', champion: 'Kaisa', team: 'CHAOS', level: 15, kills: 2, deaths: 9, assists: 9, creepScore: 150, result: null, players: [], events: [] },
    totals: { actions: 10, keys: 5, clicks: 5, effective: 10 },
    clicks: { left: 0, right: 5, middle: 0, other: 0 },
    apm: { avg: 1, peak60: 1, peak10: 1, effAvg: 1, effPeak60: 1 },
    cps: { avg: 0, peak1: 0, peak5: 0 },
    perSecondActions: [],
    perSecondClicks: [],
    keyCounts: {},
    appVersion: '0',
    ...over
  }) as MatchRecord;

const creds: LcuCredentials = { pid: 1, port: 5000, password: 'pw', protocol: 'https' };

function setup(opts: { lockfile?: () => LcuCredentials | null; responses?: Record<string, unknown | Error>; recs?: MatchRecord[] } = {}) {
  const recs = new Map((opts.recs ?? [makeRec()]).map((r) => [r.id, r]));
  const saved: MatchRecord[] = [];
  const store = {
    get: (id: string) => recs.get(id) ?? null,
    save: (r: MatchRecord): MatchSummary => {
      recs.set(r.id, r);
      saved.push(r);
      return toSummary(r);
    },
    list: () => [...recs.values()].map(toSummary)
  };
  const calls: string[] = [];
  const get = (_c: LcuCredentials, path: string) => {
    calls.push(path);
    const r = opts.responses?.[path];
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r ?? null);
  };
  const resolver = new ResultResolver(store, { lockfile: opts.lockfile ?? (() => creds), get, now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t) });
  const resolved: Array<{ id: string; result: string; source: string }> = [];
  const gaveUp: string[] = [];
  resolver.on('resolved', (s: MatchSummary, r: { result: string; source: string }) => resolved.push({ id: s.id, result: r.result, source: r.source }));
  resolver.on('gave-up', (id: string) => gaveUp.push(id));
  return { resolver, saved, calls, resolved, gaveUp, recs };
}

const eogLose = { gameId: 7, gameLength: 1425, localPlayer: { teamId: 200 }, teams: [{ teamId: 100, isWinningTeam: true }, { teamId: 200, isWinningTeam: false }] };
const historyWin = { games: { games: [{ gameId: 9, gameCreation: T0 - 1418_000 - 60_000, gameDuration: 1430, participants: [{ teamId: 200, stats: { win: true } }] }] } };

describe('ResultResolver', () => {
  beforeEach(() => vi.useFakeTimers({ now: T0 + 5_000 }));
  afterEach(() => vi.useRealTimers());

  it('maç sonu bloğu tutuyorsa ilk denemede sonucu yazar ve duyurur', async () => {
    const { resolver, saved, calls, resolved } = setup({ responses: { [EOG_PATH]: eogLose } });
    resolver.schedule('m1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([EOG_PATH]);
    expect(saved).toHaveLength(1);
    expect(saved[0].game?.result).toBe('Lose');
    expect(saved[0].resultSource).toBe('lcu-eog');
    expect(saved[0].lcuGameId).toBe(7);
    expect(resolved).toEqual([{ id: 'm1', result: 'Lose', source: 'lcu-eog' }]);
    expect(resolver.isPending('m1')).toBe(false);
  });

  it('eog yoksa (404 → null) geçmişe düşer', async () => {
    const { resolver, saved, calls } = setup({ responses: { [HISTORY_PATH]: historyWin } });
    resolver.schedule('m1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([EOG_PATH, HISTORY_PATH]);
    expect(saved[0].game?.result).toBe('Win');
    expect(saved[0].resultSource).toBe('lcu-history');
    expect(saved[0].lcuGameId).toBe(9);
    // Diğer alanlar korunur
    expect(saved[0].totals.actions).toBe(10);
    expect(saved[0].game?.kills).toBe(2);
  });

  it('istemci kapalıysa (lockfile yok) istek atmaz, aralıklarla tekrar dener; istemci açılınca doldurur', async () => {
    let open = false;
    const { resolver, saved, calls } = setup({ lockfile: () => (open ? creds : null), responses: { [HISTORY_PATH]: historyWin } });
    resolver.schedule('m1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([]);
    expect(resolver.isPending('m1')).toBe(true);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
    expect(calls).toEqual([]);
    open = true;
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1]);
    expect(calls.length).toBeGreaterThan(0);
    expect(saved[0].game?.result).toBe('Win');
  });

  it('15 dk sonra eog denenmez, doğrudan geçmiş sorgulanır', async () => {
    vi.setSystemTime(T0 + 20 * 60_000);
    const { resolver, calls, saved } = setup({ responses: { [HISTORY_PATH]: historyWin } });
    resolver.schedule('m1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([HISTORY_PATH]);
    expect(saved).toHaveLength(1);
  });

  it('ağ hatası denemeyi öldürmez; tüm denemeler tükenince vazgeçer', async () => {
    const { resolver, saved, gaveUp, calls } = setup({ responses: { [EOG_PATH]: new Error('ECONNREFUSED'), [HISTORY_PATH]: new Error('ECONNREFUSED') } });
    resolver.schedule('m1');
    await vi.advanceTimersByTimeAsync(0);
    for (const d of RETRY_DELAYS_MS) await vi.advanceTimersByTimeAsync(d);
    expect(calls.length).toBe(RETRY_DELAYS_MS.length + 1);
    expect(saved).toHaveLength(0);
    expect(gaveUp).toEqual(['m1']);
    expect(resolver.isPending('m1')).toBe(false);
  });

  it('sonucu zaten olan ya da oyunsuz kayıt için hiçbir şey yapmaz; aynı kayıt iki kez sıraya girmez', async () => {
    const withResult = makeRec({ id: 'r', game: { ...makeRec().game!, result: 'Win' } });
    const manual = makeRec({ id: 'man', source: 'manual', game: null });
    const { resolver, calls } = setup({ recs: [withResult, manual, makeRec()], responses: { [EOG_PATH]: eogLose } });
    resolver.schedule('r');
    resolver.schedule('man');
    resolver.schedule('m1');
    resolver.schedule('m1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([EOG_PATH]);
  });

  it('backfill: yalnızca son 7 günün sonuçsuz, oyunlu kayıtlarını sıraya alır', async () => {
    const old = makeRec({ id: 'old', startedAt: '2026-10-01T10:00:00.000Z', endedAt: '2026-10-01T10:20:00.000Z' });
    const done = makeRec({ id: 'done', game: { ...makeRec().game!, result: 'Lose' } });
    const manual = makeRec({ id: 'man', source: 'manual', game: null });
    const { resolver, saved } = setup({ recs: [old, done, manual, makeRec()], responses: { [EOG_PATH]: eogLose } });
    expect(resolver.backfill()).toBe(1);
    expect(resolver.isPending('m1')).toBe(true);
    expect(resolver.isPending('old')).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(saved.map((r) => r.id)).toEqual(['m1']);
  });

  it('stop bekleyen zamanlayıcıları iptal eder', async () => {
    const { resolver, calls } = setup({ lockfile: () => null });
    resolver.schedule('m1');
    resolver.stop();
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] * 2);
    expect(calls).toEqual([]);
    expect(resolver.isPending('m1')).toBe(false);
  });
});
