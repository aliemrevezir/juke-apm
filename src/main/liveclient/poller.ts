import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { GameInfo } from '@shared/types';
import { hasGameEnded, parseAllGameData } from '@shared/liveclient/parse';
import { log } from '../log';

export const LIVE_CLIENT_URL = 'https://127.0.0.1:2999/liveclientdata/allgamedata';

export type EndReason = 'event' | 'api-down';

/**
 * Oyun saati akıyor mu? İki örnek arasında oyun saati, geçen gerçek sürenin en az yarısı kadar
 * (ve en az 0,25 sn) ilerlemişse oyun oynanıyor demektir. Yükleme ekranında saat donuktur.
 */
export function clockRunning(prev: { gameTime: number; at: number } | null, gameTime: number, at: number): boolean {
  if (!prev) return false;
  const wallSec = (at - prev.at) / 1000;
  if (wallSec <= 0) return false;
  const advanced = gameTime - prev.gameTime;
  return advanced >= Math.max(0.25, wallSec * 0.5);
}

/**
 * Riot Live Client Data API yoklayıcısı (salt okunur, oyuna dokunmaz).
 * Olaylar:
 *  - 'start' (info): oyun gerçekten başladı. Yükleme ekranında API zaten cevap verir ve GameStart olayı
 *    oyun saati ~0'dayken gelir, ama saat yükleme bitene kadar donuk kalır. Bu yüzden başlangıç,
 *    oyun saatinin iki yoklama arasında gerçek zamanla birlikte akmasıyla tespit edilir.
 *  - 'update' (info): her başarılı yoklama
 *  - 'end' (info, reason, endedAtMs): GameEnd olayı ya da API art arda `failuresToEnd` kez cevap vermedi.
 *    API düştüğünde endedAtMs son başarılı yoklamanın zamanıdır; kayıt oraya kadar kesilir.
 *  - 'status': API çıktı/düştü
 * Dinleyicilerin fırlattığı hatalar yakalanır ve 'listener-error' ile duyurulur; yoklama döngüsü asla durmaz.
 */
export class LiveClientPoller extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private inGame = false;
  private started = false;
  private endedByEvent = false;
  private failures = 0;
  private lastInfo: GameInfo | null = null;
  private lastError: string | null = null;
  private lastSuccessAt = 0;
  private busy = false;
  /** Son yoklamadaki oyun saati ve zamanı (saatin akıp akmadığını anlamak için) */
  private clockSample: { gameTime: number; at: number } | null = null;

  constructor(
    private readonly intervalMs = 1000,
    /** API bu kadar ardışık yoklamada cevap vermezse oyun bitti sayılır (varsayılan 20 × 1 s = 20 s tolerans) */
    private readonly failuresToEnd = 20,
    private readonly fetcher: () => Promise<unknown> = () => fetchAllGameData(),
    private readonly now: () => number = () => Date.now()
  ) {
    super();
  }

  isInGame(): boolean {
    return this.inGame;
  }
  /** Oyun başladı (saat akıyor) ve henüz GameEnd gelmedi */
  isRunning(): boolean {
    return this.inGame && this.started && !this.endedByEvent;
  }
  getLastInfo(): GameInfo | null {
    return this.lastInfo;
  }
  getLastError(): string | null {
    return this.lastError;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), this.intervalMs);
    void this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Test edilebilir çekirdek: tek yoklama adımı. Hiçbir zaman reddedilmez. */
  async poll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    let raw: unknown;
    let failure: string | null = null;
    try {
      raw = await this.fetcher();
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
    }
    try {
      if (failure === null) this.onSuccess(raw);
      else this.onFailure(failure);
    } catch (err) {
      // Dinleyici hatası (örn. kayıt yazılamadı) yoklamayı öldürmesin
      log('live client: dinleyici hatası', String(err));
      this.safeEmit('listener-error', err);
    } finally {
      this.busy = false;
    }
  }

  private onSuccess(raw: unknown): void {
    this.failures = 0;
    this.lastError = null;
    const info = parseAllGameData(raw);
    if (!info) return;
    const now = this.now();
    this.lastInfo = info;
    this.lastSuccessAt = now;
    if (!this.inGame) {
      this.inGame = true;
      this.started = false;
      this.endedByEvent = false;
      this.clockSample = null;
      log('live client: API up', { mode: info.gameMode, gameTime: info.gameTime });
      this.safeEmit('status');
    }
    const prevSample = this.clockSample;
    this.clockSample = { gameTime: info.gameTime, at: now };
    if (!this.started && clockRunning(prevSample, info.gameTime, now)) {
      this.started = true;
      log('live client: game started', { champion: info.champion, mode: info.gameMode, gameTime: info.gameTime });
      this.safeEmit('start', info);
    }
    this.safeEmit('update', info);
    if (this.started && !this.endedByEvent && hasGameEnded(info)) {
      this.endedByEvent = true;
      log('live client: GameEnd event', { result: info.result });
      this.safeEmit('end', info, 'event' satisfies EndReason, now);
    }
  }

  private onFailure(message: string): void {
    this.lastError = message;
    if (!this.inGame) return;
    this.failures++;
    if (this.failures < this.failuresToEnd) return;
    this.inGame = false;
    const info = this.lastInfo;
    log('live client: API down', { startedBefore: this.started, endedByEvent: this.endedByEvent });
    if (this.started && !this.endedByEvent) this.safeEmit('end', info, 'api-down' satisfies EndReason, this.lastSuccessAt);
    this.started = false;
    this.endedByEvent = false;
    this.clockSample = null;
    this.safeEmit('status');
  }

  private safeEmit(event: string, ...args: unknown[]): void {
    try {
      this.emit(event, ...args);
    } catch (err) {
      if (event === 'listener-error') return;
      log(`live client: '${event}' dinleyicisi hata verdi`, String(err));
      this.emit('listener-error', err);
    }
  }
}

/**
 * Riot'un yerel sertifikası kendinden imzalı: yalnızca 127.0.0.1 için doğrulamayı kapatıyoruz.
 * Hem bağlantı hem de gövde için sert zaman aşımı var; yarım kalan yanıt sözü askıda bırakmaz.
 */
export function fetchAllGameData(timeoutMs = 1500): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      fn();
    };
    const req = https.get(LIVE_CLIENT_URL, { rejectUnauthorized: false, timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        finish(() => reject(new Error(`HTTP ${res.statusCode}`)));
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('error', (e) => finish(() => reject(e)));
      res.on('aborted', () => finish(() => reject(new Error('aborted'))));
      res.on('close', () => finish(() => reject(new Error('closed before end'))));
      res.on('end', () => {
        try {
          const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          finish(() => resolve(parsed));
        } catch (e) {
          finish(() => reject(e instanceof Error ? e : new Error(String(e))));
        }
      });
    });
    const hardTimer = setTimeout(() => {
      req.destroy(new Error('hard timeout'));
      finish(() => reject(new Error('hard timeout')));
    }, timeoutMs * 2);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => finish(() => reject(e)));
  });
}
