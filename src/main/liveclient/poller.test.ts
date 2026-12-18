import { describe, expect, it, vi } from 'vitest';

vi.mock('../log', () => ({ log: () => undefined }));

import { LiveClientPoller, clockRunning } from './poller';

const game = (gameTime: number, extraEvents: object[] = []) => ({
  activePlayer: { riotId: 'Ali#TR1', summonerName: 'Ali' },
  allPlayers: [{ championName: 'Ahri', riotId: 'Ali#TR1', summonerName: 'Ali', team: 'ORDER', scores: { kills: 1, deaths: 0, assists: 0, creepScore: 10 } }],
  events: { Events: [...(gameTime > 0 ? [{ EventName: 'GameStart', EventTime: 0 }] : []), ...extraEvents] },
  gameData: { gameMode: 'CLASSIC', gameTime, mapName: 'Map11' }
});

function makePoller(script: Array<unknown | Error>) {
  let i = 0;
  const fetcher = () => {
    const v = script[Math.min(i++, script.length - 1)];
    return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
  };
  let now = 1000;
  const p = new LiveClientPoller(1000, 3, fetcher, () => (now += 1000));
  const events: string[] = [];
  const ends: number[] = [];
  p.on('start', (info) => events.push(`start:${info.champion}`));
  p.on('end', (info, reason, endedAt) => {
    events.push(`end:${reason}:${info?.result ?? 'null'}`);
    ends.push(endedAt);
  });
  return { p, events, ends, clock: () => now };
}

describe('LiveClientPoller', () => {
  it('yükleme ekranında başlatmaz, oyun başlayınca start, GameEnd olayında end', async () => {
    const { p, events } = makePoller([game(0), game(0), game(5), game(60), game(1500, [{ EventName: 'GameEnd', Result: 'Win' }]), new Error('ECONNREFUSED')]);
    for (let k = 0; k < 9; k++) await p.poll();
    expect(events).toEqual(['start:Ahri', 'end:event:Win']);
    expect(p.isInGame()).toBe(false); // 3 ardışık hata sonrası API düştü
  });

  it('API aniden düşerse 3 hata sonra end (api-down), bitiş zamanı son başarılı yoklama', async () => {
    const { p, events, ends } = makePoller([game(10), game(12), new Error('x')]);
    await p.poll();
    expect(p.isInGame()).toBe(true);
    await p.poll(); // son başarılı: now = 3000
    await p.poll();
    await p.poll();
    expect(events).toEqual(['start:Ahri']);
    await p.poll();
    expect(events).toEqual(['start:Ahri', 'end:api-down:null']);
    expect(ends).toEqual([3000]);
  });

  it('dinleyici hata fırlatsa bile yoklama durmaz ve listener-error yayılır', async () => {
    const { p, events } = makePoller([game(10), game(20), game(30)]);
    const errors: string[] = [];
    p.on('listener-error', (e: Error) => errors.push(e.message));
    p.on('update', () => {
      throw new Error('kayıt yazılamadı');
    });
    await p.poll();
    await p.poll();
    expect(events).toEqual(['start:Ahri']);
    expect(errors).toEqual(['kayıt yazılamadı', 'kayıt yazılamadı']);
    expect(p.isInGame()).toBe(true);
    expect(p.getLastInfo()?.gameTime).toBe(20);
  });

  it('geçici tek hata oyunu bitirmez', async () => {
    const { p, events } = makePoller([game(10), new Error('x'), game(14), game(16)]);
    for (let k = 0; k < 4; k++) await p.poll();
    expect(events).toEqual(['start:Ahri']);
    expect(p.isInGame()).toBe(true);
    expect(p.getLastInfo()?.gameTime).toBe(16);
  });

  it('gerçek yükleme ekranı: GameStart olayı var ama saat donuk → başlatmaz; saat akınca start', async () => {
    // Gözlenen: API açılınca gameTime 0.03'te ~60 sn donuk kaldı, GameStart olayı EventTime 0.03 ile hazırdı
    const loading = game(0.03, [{ EventName: 'GameStart', EventTime: 0.03 }]);
    const { p, events } = makePoller([loading, loading, loading, loading, game(1.05), game(2.06)]);
    for (let k = 0; k < 4; k++) await p.poll();
    expect(events).toEqual([]);
    expect(p.isInGame()).toBe(true);
    expect(p.isRunning()).toBe(false);
    await p.poll();
    expect(events).toEqual(['start:Ahri']);
    expect(p.isRunning()).toBe(true);
  });

  it('uygulama maç ortasında açılırsa ikinci yoklamada başlar; GameEnd sonrası isRunning false', async () => {
    const { p, events } = makePoller([game(600), game(601), game(1500, [{ EventName: 'GameEnd', Result: 'Lose' }])]);
    await p.poll();
    expect(events).toEqual([]);
    await p.poll();
    expect(events).toEqual(['start:Ahri']);
    await p.poll();
    expect(events).toEqual(['start:Ahri', 'end:event:Lose']);
    expect(p.isRunning()).toBe(false);
  });

  it('oyun yokken hatalar sessizdir', async () => {
    const { p, events } = makePoller([new Error('ECONNREFUSED')]);
    for (let k = 0; k < 5; k++) await p.poll();
    expect(events).toEqual([]);
    expect(p.getLastError()).toBe('ECONNREFUSED');
  });
});

describe('clockRunning', () => {
  it('saat gerçek zamanla akıyorsa true, donuk ya da ilk örnekse false', () => {
    expect(clockRunning(null, 5, 1000)).toBe(false);
    expect(clockRunning({ gameTime: 0.03, at: 0 }, 0.03, 1000)).toBe(false);
    expect(clockRunning({ gameTime: 0.03, at: 0 }, 0.2, 1000)).toBe(false);
    expect(clockRunning({ gameTime: 0.03, at: 0 }, 1.03, 1000)).toBe(true);
    // Arada hata olup 3 sn geçtiyse saat de ~3 sn ilerlemeli
    expect(clockRunning({ gameTime: 10, at: 0 }, 11, 3000)).toBe(false);
    expect(clockRunning({ gameTime: 10, at: 0 }, 13, 3000)).toBe(true);
    expect(clockRunning({ gameTime: 10, at: 1000 }, 11, 1000)).toBe(false);
  });
});
