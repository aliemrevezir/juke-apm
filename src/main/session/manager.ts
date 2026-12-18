import { EventEmitter } from 'node:events';
import type { GameInfo, HookStatus, LiveStats, MatchSummary } from '@shared/types';
import { MetricsEngine, toMatchRecord } from '@shared/metrics/engine';
import type { InputHook } from '../input/hook';
import type { LiveClientPoller } from '../liveclient/poller';
import type { MatchStore, SettingsStore } from '../storage/store';
import type { FocusWatcher } from '../input/focus';
import { log } from '../log';

/**
 * Oturum durum makinesi: boşta → kayıt (auto | manual) → kaydet.
 * - Live Client 'start' → autoRecord açıksa ve manuel oturum yoksa otomatik kayıt.
 * - Live Client 'end' (GameEnd olayı ya da API düştü) → otomatik kaydı kapat, sonucu yaz.
 * - Manuel oturum kullanıcı durdurana kadar sürer; o sırada maç başlarsa oyun bilgisi eklenir.
 */
/** API düştükten sonra aynı maça yeniden bağlanmayı bekleme süresi */
export const RECONNECT_GRACE_MS = 90_000;

export class SessionManager extends EventEmitter {
  private active: { source: 'auto' | 'manual'; startedAt: number } | null = null;
  private gameAtStart: GameInfo | null = null;
  private lastGame: GameInfo | null = null;
  private pendingEnd: { timer: NodeJS.Timeout; endedAt: number; game: GameInfo | null } | null = null;

  constructor(
    private readonly engine: MetricsEngine,
    private readonly store: MatchStore,
    private readonly settings: SettingsStore,
    private readonly poller: LiveClientPoller,
    private readonly hook: InputHook,
    private readonly appVersion: string,
    private readonly focus: FocusWatcher | null = null
  ) {
    super();
  }

  /**
   * Odak filtresi: ayar açıkken, otomatik maç kaydı sürerken ve ön plan biliniyorken
   * LoL önde değilse olaylar sayılmaz. Manuel oturumlar her zaman sayar.
   */
  isFocusPaused(): boolean {
    if (!this.settings.get().focusFilter) return false;
    if (this.active?.source !== 'auto') return false;
    const f = this.focus?.getState();
    return !!f && f.known && !f.isLoL;
  }

  wire(): void {
    this.hook.on('keydown', (code: number, t: number) => {
      this.hook.noteEventSeen();
      if (this.isFocusPaused()) return;
      this.engine.keyDown(code, t);
    });
    this.hook.on('keyup', (code: number) => this.engine.keyUp(code));
    this.hook.on('mousedown', (button: number, t: number) => {
      this.hook.noteEventSeen();
      if (this.isFocusPaused()) return;
      this.engine.mouseDown(button, t);
    });
    this.focus?.on('change', () => {
      // Odak değişince basılı tuş takibi sıfırlansın (LoL'e dönünce tuş tekrar sayılsın)
      this.engine.releaseAllKeys();
      this.emit('changed');
    });

    this.poller.on('start', (info: GameInfo) => {
      if (this.pendingEnd) {
        const prev = this.pendingEnd.game;
        const sameGame = !!prev && prev.riotId === info.riotId && prev.champion === info.champion && info.gameTime >= prev.gameTime - 5;
        clearTimeout(this.pendingEnd.timer);
        this.pendingEnd = null;
        if (sameGame) {
          log('session: aynı maça yeniden bağlanıldı, kayıt sürüyor', { champion: info.champion, gameTime: info.gameTime });
          this.lastGame = info;
          this.emit('changed');
          return;
        }
        log('session: farklı maç geldi, bekleyen oturum kapatılıyor');
        this.finish('api-down', this.lastSuccessfulEnd ?? undefined);
      }
      this.lastGame = info;
      if (this.active) {
        if (this.active.source === 'manual' && !this.gameAtStart) this.gameAtStart = info;
        return;
      }
      if (!this.settings.get().autoRecord) return;
      this.begin('auto', info);
    });
    this.poller.on('update', (info: GameInfo) => {
      this.lastGame = info;
    });
    this.poller.on('end', (info: GameInfo | null, reason: string, endedAt: number) => {
      if (info) this.lastGame = info;
      if (this.active?.source !== 'auto') return;
      if (reason === 'api-down') {
        // Kopma olabilir: 90 sn içinde aynı maç geri gelirse kayıt kesilmeden sürer
        this.lastSuccessfulEnd = endedAt;
        if (this.pendingEnd) clearTimeout(this.pendingEnd.timer);
        const timer = setTimeout(() => {
          this.pendingEnd = null;
          this.finish('api-down', endedAt);
        }, RECONNECT_GRACE_MS);
        this.pendingEnd = { timer, endedAt, game: info };
        log('session: API düştü, yeniden bağlanma bekleniyor', { graceSec: RECONNECT_GRACE_MS / 1000 });
        return;
      }
      this.finish(reason, endedAt);
    });
    this.hook.on('status', (s: HookStatus) => {
      if (s.state !== 'running') this.engine.releaseAllKeys();
    });
  }

  private lastSuccessfulEnd: number | null = null;

  /** Uygulama kapanırken: açık oturum varsa kaydet */
  finishActive(reason: string): void {
    if (this.pendingEnd) {
      clearTimeout(this.pendingEnd.timer);
      const endedAt = this.pendingEnd.endedAt;
      this.pendingEnd = null;
      this.finish(reason, endedAt);
      return;
    }
    if (this.active) this.finish(reason);
  }

  /** Bekleyen (kopma sonrası) kapanış var mı */
  isWaitingReconnect(): boolean {
    return this.pendingEnd !== null;
  }

  getActive(): { source: 'auto' | 'manual'; startedAt: number } | null {
    return this.active;
  }

  startManual(): boolean {
    if (this.active) return false;
    this.begin('manual', this.poller.isInGame() ? this.poller.getLastInfo() : null);
    return true;
  }

  stopManual(): boolean {
    if (this.active?.source !== 'manual') return false;
    this.finish('manual-stop');
    return true;
  }

  tick(now: number): LiveStats {
    return this.engine.tick(now);
  }

  private begin(source: 'auto' | 'manual', game: GameInfo | null): void {
    const now = Date.now();
    this.engine.setOptions({ countModifiers: this.settings.get().countModifiers });
    this.engine.startSession(now, source);
    this.active = { source, startedAt: now };
    this.gameAtStart = game;
    log('session: başladı', { source, champion: game?.champion ?? null });
    this.emit('changed');
    this.emit('started', source, game);
  }

  private finish(reason: string, endedAt?: number): void {
    if (!this.active) return;
    if (this.pendingEnd) {
      clearTimeout(this.pendingEnd.timer);
      this.pendingEnd = null;
    }
    const { source, startedAt } = this.active;
    const now = Date.now();
    const end = endedAt && endedAt > startedAt && endedAt <= now ? endedAt : now;
    const result = this.engine.stopSession(end);
    this.active = null;
    // Oyun bilgisi: maç bitişindeki (sonuç, KDA) son bilgi; yoksa başlangıçtaki
    const game = this.lastGame && this.gameAtStart && this.lastGame.riotId === this.gameAtStart.riotId ? this.lastGame : this.gameAtStart ?? (source === 'auto' ? this.lastGame : null);
    const min = this.settings.get().minSessionSec;
    if (result.durationSec < min) {
      log('session: çok kısa, atıldı', { source, reason, durationSec: result.durationSec, min });
      this.emit('changed');
      this.emit('discarded', result.durationSec);
      return;
    }
    const rec = toMatchRecord(result, source, game, this.appVersion, this.gameAtStart?.gameTime ?? null);
    this.gameAtStart = null;
    let summary: MatchSummary;
    try {
      summary = this.store.save(rec);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log('session: KAYIT YAZILAMADI', { id: rec.id, message });
      this.emit('changed');
      this.emit('save-error', message);
      return;
    }
    log('session: bitti', { source, reason, id: rec.id, apmAvg: rec.apm.avg, cpsPeak: rec.cps.peak1, result: rec.game?.result ?? null });
    this.emit('changed');
    this.emit('saved', summary);
  }
}
