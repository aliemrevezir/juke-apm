import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';

vi.mock('../log', () => ({ log: () => undefined }));

import { RECONNECT_GRACE_MS, SessionManager } from './manager';
import { FocusWatcher } from '../input/focus';
import { MetricsEngine } from '@shared/metrics/engine';
import type { GameInfo, MatchRecord, Settings } from '@shared/types';
import { DEFAULT_SETTINGS } from '@shared/types';
import codes from '@shared/keycodes.json';

const K = codes as Record<string, number>;

const info = (over: Partial<GameInfo> = {}): GameInfo => ({
  gameMode: 'CLASSIC', mapName: 'Map11', gameTime: 10, riotId: 'A#1', champion: 'Ahri', team: 'ORDER', level: 1, kills: 0, deaths: 0, assists: 0, creepScore: 0, result: null, players: [], events: [], ...over
});

function setup(settingsOver: Partial<Settings> = {}) {
  let settings: Settings = { ...DEFAULT_SETTINGS, minSessionSec: 0, ...settingsOver };
  const saved: MatchRecord[] = [];
  const store = { save: (r: MatchRecord) => { saved.push(r); return { id: r.id } as never; } } as never;
  const settingsStore = { get: () => settings, update: (p: Partial<Settings>) => (settings = { ...settings, ...p }) } as never;
  const poller = Object.assign(new EventEmitter(), { inGame: false, last: null as GameInfo | null, isInGame() { return this.inGame; }, getLastInfo() { return this.last; } });
  const hook = Object.assign(new EventEmitter(), { noteEventSeen: vi.fn() });
  const engine = new MetricsEngine();
  const focus = new FocusWatcher();
  const sm = new SessionManager(engine, store, settingsStore, poller as never, hook as never, '0.0.0', focus);
  sm.wire();
  const press = (code: number) => { hook.emit('keydown', code, Date.now()); hook.emit('keyup', code, Date.now()); };
  const click = (b: number) => hook.emit('mousedown', b, Date.now());
  return { sm, saved, poller, hook, press, click, engine, focus };
}

describe('SessionManager', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-11-04T01:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('maç başlar → otomatik kayıt; GameEnd → sonuçla kaydeder', () => {
    const { sm, saved, poller, press, click } = setup();
    poller.inGame = true;
    poller.emit('start', info());
    expect(sm.getActive()?.source).toBe('auto');
    for (let i = 0; i < 30; i++) { press(K.Q); click(2); vi.advanceTimersByTime(1000); }
    poller.emit('update', info({ gameTime: 40, kills: 2 }));
    poller.emit('end', info({ gameTime: 41, kills: 2, result: 'Win' }), 'event');
    expect(sm.getActive()).toBeNull();
    expect(saved).toHaveLength(1);
    expect(saved[0].source).toBe('auto');
    expect(saved[0].game?.result).toBe('Win');
    expect(saved[0].game?.kills).toBe(2);
    expect(saved[0].totals).toMatchObject({ actions: 60, keys: 30, clicks: 30 });
    expect(saved[0].durationSec).toBe(30);
  });

  it('API düşünce 90 sn beklenir; gelmezse bitiş zamanı geriye çekilir, sonraki aksiyonlar kırpılır', () => {
    const { sm, saved, poller, press } = setup();
    poller.emit('start', info());
    const t0 = Date.now();
    for (let i = 0; i < 20; i++) { press(K.Q); vi.advanceTimersByTime(1000); }
    const lastOk = t0 + 20_000;
    for (let i = 0; i < 10; i++) { press(K.Q); vi.advanceTimersByTime(1000); } // API düşmüş, kullanıcı lobide tıklıyor
    poller.emit('end', info(), 'api-down', lastOk);
    expect(saved).toHaveLength(0);
    expect(sm.isWaitingReconnect()).toBe(true);
    vi.advanceTimersByTime(RECONNECT_GRACE_MS + 1);
    expect(saved).toHaveLength(1);
    expect(saved[0].durationSec).toBe(20);
    expect(saved[0].perSecondActions).toHaveLength(20);
    expect(saved[0].totals.actions).toBe(30); // toplam sayaç kırpılmaz, bucket'lar kırpılır
    expect(saved[0].gameTimeAtStart).toBe(10);
  });

  it('kopma sonrası aynı maç geri gelirse kayıt kesilmez, tek kayıt olur', () => {
    const { sm, saved, poller, press } = setup();
    poller.emit('start', info({ gameTime: 100 }));
    vi.advanceTimersByTime(30_000);
    poller.emit('end', info({ gameTime: 130 }), 'api-down', Date.now());
    vi.advanceTimersByTime(40_000);
    poller.emit('start', info({ gameTime: 175 })); // aynı riotId + şampiyon, gameTime ilerlemiş
    expect(sm.isWaitingReconnect()).toBe(false);
    expect(sm.getActive()?.source).toBe('auto');
    expect(saved).toHaveLength(0);
    press(K.Q);
    vi.advanceTimersByTime(30_000);
    poller.emit('end', info({ gameTime: 205, result: 'Win' }), 'event', Date.now());
    expect(saved).toHaveLength(1);
    expect(saved[0].durationSec).toBe(100);
    expect(saved[0].game?.result).toBe('Win');
  });

  it('kopma sonrası farklı maç gelirse eski oturum kapanır, yeni oturum başlar', () => {
    const { sm, saved, poller } = setup();
    poller.emit('start', info({ champion: 'Ahri' }));
    vi.advanceTimersByTime(10_000);
    poller.emit('end', info({ champion: 'Ahri' }), 'api-down', Date.now());
    vi.advanceTimersByTime(5_000);
    poller.emit('start', info({ champion: 'Jinx', gameTime: 3 }));
    expect(saved).toHaveLength(1);
    expect(saved[0].game?.champion).toBe('Ahri');
    expect(saved[0].durationSec).toBe(10);
    expect(sm.getActive()?.source).toBe('auto');
  });

  it('kopma beklerken uygulama kapanırsa oturum kaydedilir', () => {
    const { sm, saved, poller } = setup();
    poller.emit('start', info());
    vi.advanceTimersByTime(10_000);
    poller.emit('end', info(), 'api-down', Date.now());
    sm.finishActive('quit');
    expect(saved).toHaveLength(1);
    expect(sm.isWaitingReconnect()).toBe(false);
  });

  it('kayıt yazılamazsa save-error yayılır ve oturum kapanır', () => {
    const { sm, poller } = setup();
    const err = vi.fn();
    sm.on('save-error', err);
    (sm as unknown as { store: { save: () => never } }).store.save = () => {
      throw new Error('disk dolu');
    };
    poller.emit('start', info());
    vi.advanceTimersByTime(5000);
    poller.emit('end', info(), 'event', Date.now());
    expect(err).toHaveBeenCalledWith('disk dolu');
    expect(sm.getActive()).toBeNull();
  });

  it('finishActive açık oturumu kaydeder', () => {
    const { sm, saved, poller } = setup();
    poller.emit('start', info());
    vi.advanceTimersByTime(3000);
    sm.finishActive('quit');
    expect(saved).toHaveLength(1);
    sm.finishActive('quit');
    expect(saved).toHaveLength(1);
  });

  it('odak filtresi: maç kaydında LoL önde değilken sayılmaz, manuel oturumda sayılır', () => {
    const { sm, saved, poller, press, focus } = setup();
    focus.setState({ known: true, isLoL: true, app: 'League of Legends', bundleId: 'com.riotgames.LeagueofLegends.GameClient' });
    poller.emit('start', info());
    press(K.Q);
    focus.setState({ known: true, isLoL: false, app: 'Discord', bundleId: 'com.hnc.Discord' });
    expect(sm.isFocusPaused()).toBe(true);
    press(K.Q);
    press(K.Q);
    focus.setState({ known: true, isLoL: true, app: 'League of Legends', bundleId: 'com.riotgames.LeagueofLegends.GameClient' });
    press(K.W);
    vi.advanceTimersByTime(5000);
    poller.emit('end', info({ result: 'Win' }), 'event', Date.now());
    expect(saved[0].totals.actions).toBe(2);
    // manuel oturum: filtre uygulanmaz
    focus.setState({ known: true, isLoL: false, app: 'Discord', bundleId: 'com.hnc.Discord' });
    sm.startManual();
    expect(sm.isFocusPaused()).toBe(false);
    press(K.Q);
    vi.advanceTimersByTime(5000);
    sm.stopManual();
    expect(saved[1].totals.actions).toBe(1);
  });

  it('odak filtresi kapalıysa ya da ön plan bilinmiyorsa her şey sayılır', () => {
    const a = setup({ focusFilter: false });
    a.focus.setState({ known: true, isLoL: false, app: 'X', bundleId: 'x' });
    a.poller.emit('start', info());
    expect(a.sm.isFocusPaused()).toBe(false);
    const b = setup();
    b.focus.setState({ known: false, isLoL: true, app: '', bundleId: '' });
    b.poller.emit('start', info());
    expect(b.sm.isFocusPaused()).toBe(false);
  });

  it('çok kısa oturum atılır', () => {
    const { sm, saved, poller } = setup({ minSessionSec: 60 });
    const discarded = vi.fn();
    sm.on('discarded', discarded);
    poller.emit('start', info());
    vi.advanceTimersByTime(10_000);
    poller.emit('end', info(), 'event', Date.now());
    expect(saved).toHaveLength(0);
    expect(discarded).toHaveBeenCalledWith(10);
  });

  it('autoRecord kapalıyken maç kaydı başlamaz', () => {
    const { sm, poller } = setup({ autoRecord: false });
    poller.emit('start', info());
    expect(sm.getActive()).toBeNull();
  });

  it('manuel oturum: maç başlasa da sürer, oyun bilgisi eklenir, kullanıcı durdurunca kaydedilir', () => {
    const { sm, saved, poller, press } = setup();
    expect(sm.startManual()).toBe(true);
    expect(sm.startManual()).toBe(false);
    vi.advanceTimersByTime(5000);
    poller.inGame = true;
    poller.emit('start', info());
    expect(sm.getActive()?.source).toBe('manual');
    press(K.W);
    vi.advanceTimersByTime(5000);
    poller.emit('end', info({ result: 'Lose' }), 'event'); // manuel oturumu kapatmaz
    expect(sm.getActive()?.source).toBe('manual');
    expect(sm.stopManual()).toBe(true);
    expect(saved).toHaveLength(1);
    expect(saved[0].source).toBe('manual');
    expect(saved[0].game?.champion).toBe('Ahri');
    expect(saved[0].game?.result).toBe('Lose');
    expect(saved[0].durationSec).toBe(10);
    expect(sm.stopManual()).toBe(false);
  });
});
