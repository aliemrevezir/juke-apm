import { EventEmitter } from 'node:events';
import type { MatchRecord, MatchSummary } from '@shared/types';
import type { MatchStore } from '../storage/store';
import { log } from '../log';
import { lcuGet } from './client';
import { readLockfile, type LcuCredentials } from './lockfile';
import { EOG_FRESH_MS, resultFromEog, resultFromHistory, type ResolvedResult } from './result';

export const EOG_PATH = '/lol-end-of-game/v1/eog-stats-block';
export const HISTORY_PATH = '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=9';

/** Deneme aralıkları (ms): maç sonu ekranı, istatistik ekranı, istemcinin geçmişi işlemesi, oyuncunun istemciyi sonra açması */
export const RETRY_DELAYS_MS = [10_000, 45_000, 120_000, 300_000, 900_000, 1_800_000];
/** Açılışta geriye dönük doldurma penceresi */
export const BACKFILL_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

export interface ResolverDeps {
  lockfile: () => LcuCredentials | null;
  get: (creds: LcuCredentials, path: string) => Promise<unknown>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => NodeJS.Timeout;
  clearTimer: (t: NodeJS.Timeout) => void;
}

const defaultDeps: ResolverDeps = {
  lockfile: () => readLockfile(),
  get: async (creds, path) => (await lcuGet(creds, path)).body,
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t)
};

/**
 * Sonucu boş kalan maçları League Client (LCU) üzerinden sonradan doldurur.
 * Olaylar: 'resolved' (summary, result) · 'gave-up' (id)
 * LCU'ya yalnızca okuma isteği atılır; istemci kapalıysa (lockfile yok) sonraki denemeye bırakılır.
 */
export class ResultResolver extends EventEmitter {
  private readonly pending = new Map<string, { attempt: number; timer: NodeJS.Timeout | null }>();
  private readonly deps: ResolverDeps;

  constructor(
    private readonly store: Pick<MatchStore, 'get' | 'save' | 'list'>,
    deps: Partial<ResolverDeps> = {}
  ) {
    super();
    this.deps = { ...defaultDeps, ...deps };
  }

  /** Kaydedilen maçın sonucu boşsa denemeleri başlat (ilk deneme hemen) */
  schedule(id: string, firstDelayMs = 0): void {
    if (this.pending.has(id)) return;
    const entry = { attempt: 0, timer: null as NodeJS.Timeout | null };
    this.pending.set(id, entry);
    entry.timer = this.deps.setTimer(() => void this.attempt(id), firstDelayMs);
  }

  /** Açılışta: son 7 günün sonuçsuz oyun kayıtlarını sıraya al */
  backfill(): number {
    const now = this.deps.now();
    let n = 0;
    for (const s of this.store.list()) {
      if (s.result !== null || !s.champion) continue; // oyun bilgisi olmayan (manuel, maçsız) kayıtlar doldurulamaz
      if (now - Date.parse(s.startedAt) > BACKFILL_MAX_AGE_MS) continue;
      const rec = this.store.get(s.id);
      if (!rec?.game || rec.game.result) continue;
      this.schedule(s.id, 5_000 + n * 2_000);
      n++;
    }
    if (n) log('lcu: açılışta sonuçsuz kayıt sırada', { count: n });
    return n;
  }

  isPending(id: string): boolean {
    return this.pending.has(id);
  }

  stop(): void {
    for (const e of this.pending.values()) if (e.timer) this.deps.clearTimer(e.timer);
    this.pending.clear();
  }

  /** Test edilebilir çekirdek: tek deneme. Asla fırlatmaz. */
  async attempt(id: string): Promise<void> {
    const entry = this.pending.get(id);
    if (!entry) return;
    entry.timer = null;
    const rec = this.store.get(id);
    if (!rec || !rec.game || rec.game.result) {
      this.pending.delete(id);
      return;
    }
    const creds = this.deps.lockfile();
    if (!creds) {
      this.retry(id, entry, 'istemci kapalı');
      return;
    }
    let resolved: ResolvedResult | null = null;
    let error: string | null = null;
    try {
      const now = this.deps.now();
      if (now - Date.parse(rec.endedAt) <= EOG_FRESH_MS) {
        const eog = await this.deps.get(creds, EOG_PATH);
        resolved = resultFromEog(eog, rec, now);
      }
      if (!resolved) {
        const hist = await this.deps.get(creds, HISTORY_PATH);
        resolved = resultFromHistory(hist, rec);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (!resolved) {
      this.retry(id, entry, error ?? 'eşleşen maç yok');
      return;
    }
    this.pending.delete(id);
    const updated: MatchRecord = { ...rec, game: { ...rec.game, result: resolved.result }, resultSource: resolved.source, lcuGameId: resolved.gameId };
    let summary: MatchSummary;
    try {
      summary = this.store.save(updated);
    } catch (err) {
      log('lcu: sonuç yazılamadı', { id, message: err instanceof Error ? err.message : String(err) });
      return;
    }
    log('lcu: sonuç dolduruldu', { id, result: resolved.result, source: resolved.source, gameId: resolved.gameId });
    this.emit('resolved', summary, resolved);
  }

  private retry(id: string, entry: { attempt: number; timer: NodeJS.Timeout | null }, why: string): void {
    const delay = RETRY_DELAYS_MS[entry.attempt];
    if (delay === undefined) {
      this.pending.delete(id);
      log('lcu: sonuç doldurulamadı, vazgeçildi', { id, why });
      this.emit('gave-up', id);
      return;
    }
    entry.attempt++;
    log('lcu: sonuç yok, tekrar denenecek', { id, why, inSec: delay / 1000, attempt: entry.attempt });
    entry.timer = this.deps.setTimer(() => void this.attempt(id), delay);
  }
}
