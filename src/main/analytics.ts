import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log } from './log';

/**
 * Anonim kullanım istatistikleri (PostHog, AB sunucusu).
 *
 * - Bağımlılık yok: PostHog capture API'sine doğrudan POST.
 * - Kimlik: ilk açılışta üretilen rastgele UUID (<userData>/analytics-id). Kullanıcı adı, Riot ID, tuş verisi gönderilmez.
 * - Ayarlar › "Anonim kullanım istatistikleri" kapalıysa hiçbir şey gönderilmez.
 * - Ağ hatası uygulamayı etkilemez; günlüğe yazılır, olay düşer.
 */

export const POSTHOG_HOST = 'https://eu.i.posthog.com';
/** Proje anahtarı (phc_): istemcilere gömülmek için tasarlanmış, gizli değil; yalnızca olay yazabilir. */
export const POSTHOG_PROJECT_KEY = 'phc_xyBSXXa7tuwmkwAhNStohCVxEEiVh4ty2sjQQi6bvzvi';
const CAPTURE_PATH = '/i/v0/e/';
const TIMEOUT_MS = 5_000;

export type AnalyticsEvent = 'app_opened' | 'app_updated' | 'match_started' | 'match_ended' | 'share_card_saved' | 'update_available' | 'update_download_clicked';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

export interface AnalyticsOptions {
  distinctId: string;
  isEnabled: () => boolean;
  /** Her olaya eklenen sabit özellikler (sürüm, platform…) */
  baseProps: Record<string, unknown>;
  fetchImpl?: FetchLike;
  now?: () => Date;
}

export class Analytics {
  private readonly pending = new Set<Promise<void>>();
  private readonly fetchImpl: FetchLike;
  private readonly now: () => Date;

  constructor(private readonly opts: AnalyticsOptions) {
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.now = opts.now ?? (() => new Date());
  }

  capture(event: AnalyticsEvent, props: Record<string, unknown> = {}): void {
    if (!this.opts.isEnabled()) return;
    const body = JSON.stringify({
      api_key: POSTHOG_PROJECT_KEY,
      event,
      distinct_id: this.opts.distinctId,
      timestamp: this.now().toISOString(),
      properties: { ...this.opts.baseProps, ...props, $lib: 'juke-apm-desktop' }
    });
    const p = this.send(body).finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Kapanışta bekleyen istekleri en fazla `timeoutMs` bekle */
  async flush(timeoutMs = 2_000): Promise<void> {
    if (this.pending.size === 0) return;
    await Promise.race([Promise.allSettled([...this.pending]), new Promise((r) => setTimeout(r, timeoutMs))]);
  }

  private async send(body: string): Promise<void> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(POSTHOG_HOST + CAPTURE_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
      if (!res.ok) log('analitik: gönderilemedi', { status: res.status });
    } catch (e) {
      log('analitik: ağ hatası', String(e));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Kalıcı anonim kimlik: yoksa üret ve kaydet; dosya yazılamazsa bu açılış için geçici kimlik */
export function loadOrCreateDistinctId(userData: string): string {
  const p = join(userData, 'analytics-id');
  try {
    if (existsSync(p)) {
      const id = readFileSync(p, 'utf8').trim();
      if (/^[0-9a-f-]{36}$/i.test(id)) return id;
    }
  } catch {
    // okunamadı: yenisini üret
  }
  const id = randomUUID();
  try {
    writeFileSync(p, id);
  } catch (e) {
    log('analitik: kimlik yazılamadı', String(e));
  }
  return id;
}

/**
 * Bu açılıştaki sürümü <userData>/last-version'a yazar, öncekini döndürür.
 * - previous null: ilk kayıt (yeni kurulum ya da bu özellikten önceki bir sürümden gelen kullanıcı)
 * - previous !== current: kullanıcı sürüm değiştirdi (güncelleme ya da geri dönüş)
 */
export function recordAppVersion(userData: string, current: string): { previous: string | null; changed: boolean } {
  const p = join(userData, 'last-version');
  let previous: string | null = null;
  try {
    if (existsSync(p)) previous = readFileSync(p, 'utf8').trim() || null;
  } catch {
    // okunamadı: ilk kayıt say
  }
  if (previous !== current) {
    try {
      writeFileSync(p, current);
    } catch (e) {
      log('sürüm kaydı yazılamadı', String(e));
    }
  }
  return { previous, changed: previous !== null && previous !== current };
}
