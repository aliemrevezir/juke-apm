import { EventEmitter } from 'node:events';
import { compareVersions, LATEST_RELEASE_API, parseRelease, type UpdateStatus } from '@shared/update';
import { log } from './log';

/**
 * Yeni sürüm denetimi: GitHub'daki son yayımı okur, yeni sürüm varsa 'status' olayıyla bildirir.
 * İndirme/kurma yapmaz (uygulama notarize değil); kullanıcı indirme bağlantısını tarayıcıda açar.
 * GitHub kimliksiz API sınırı saatte 60 istek/IP: 6 saatte bir denetim bunun çok altında kalır.
 */

type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface UpdateCheckerOptions {
  currentVersion: string;
  platform: string;
  arch: string;
  fetchImpl?: FetchLike;
  now?: () => number;
  timeoutMs?: number;
}

export const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const FIRST_CHECK_DELAY_MS = 15_000;

export class UpdateChecker extends EventEmitter {
  private status: UpdateStatus;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private inflight: Promise<UpdateStatus> | null = null;
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly opts: UpdateCheckerOptions) {
    super();
    this.status = { state: 'idle', current: opts.currentVersion };
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.now = opts.now ?? Date.now;
  }

  getStatus(): UpdateStatus {
    return this.status;
  }

  /** Açılıştan kısa süre sonra ve sonra düzenli aralıkla denetle */
  start(): void {
    this.stop();
    this.timers.push(setTimeout(() => void this.check(), FIRST_CHECK_DELAY_MS));
    this.timers.push(setInterval(() => void this.check(), UPDATE_INTERVAL_MS));
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** Aynı anda tek istek; sonucu döndürür ve 'status' yayar */
  check(): Promise<UpdateStatus> {
    if (this.inflight) return this.inflight;
    this.inflight = this.run().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async run(): Promise<UpdateStatus> {
    const current = this.opts.currentVersion;
    // Önceki "available" sonucu denetim sırasında kaybolmasın: yalnızca ilk denetimde "checking" göster
    if (this.status.state !== 'available') this.set({ state: 'checking', current });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 10_000);
    try {
      const res = await this.fetchImpl(LATEST_RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `JukeAPM/${current}` },
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const latest = parseRelease(await res.json(), this.opts.platform, this.opts.arch);
      if (!latest) throw new Error('geçersiz yanıt');
      const checkedAt = this.now();
      if (compareVersions(latest.version, current) > 0) {
        if (this.status.state !== 'available' || this.status.latest.version !== latest.version) log('güncelleme: yeni sürüm', { current, latest: latest.version });
        return this.set({ state: 'available', current, checkedAt, latest });
      }
      return this.set({ state: 'up-to-date', current, checkedAt });
    } catch (err) {
      const error = ctrl.signal.aborted ? 'zaman aşımı' : err instanceof Error ? err.message : String(err);
      log('güncelleme denetimi başarısız', error);
      // Bilinen yeni sürüm varsa geçici ağ hatası onu silmesin
      if (this.status.state === 'available') return this.status;
      return this.set({ state: 'error', current, checkedAt: this.now(), error });
    } finally {
      clearTimeout(timer);
    }
  }

  private set(s: UpdateStatus): UpdateStatus {
    this.status = s;
    this.emit('status', s);
    return s;
  }
}
