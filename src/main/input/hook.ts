import { EventEmitter } from 'node:events';
import { systemPreferences } from 'electron';
import type { HookStatus } from '@shared/types';
import { log } from '../log';

type UiohookModule = typeof import('uiohook-napi');

/**
 * uiohook-napi sarmalayıcısı. Native modül tembel yüklenir ki yüklenemezse uygulama açılmaya devam etsin.
 * start()/stop() idempotenttir: native start/stop yalnızca durum gerçekten değişirken çağrılır.
 * Olay zamanı için Date.now() kullanılır (libuiohook'un time alanı platforma göre epoch olmayabilir).
 */
export class InputHook extends EventEmitter {
  private mod: UiohookModule | null = null;
  private loadError: string | null = null;
  private promptedAccessibility = false;
  private nativeRunning = false;
  private status: HookStatus = { state: 'stopped' };
  private eventCount = 0;

  getStatus(): HookStatus {
    return this.status;
  }

  getEventCount(): number {
    return this.eventCount;
  }

  isRunning(): boolean {
    return this.nativeRunning;
  }

  /** macOS: Erişilebilirlik güvenilir mi (Giriş İzleme için doğrudan API yok) */
  accessibilityTrusted(): boolean | null {
    if (process.platform !== 'darwin') return null;
    try {
      return systemPreferences.isTrustedAccessibilityClient(false);
    } catch {
      return null;
    }
  }

  start(): HookStatus {
    if (this.nativeRunning) return this.status;
    if (!this.mod) {
      if (this.loadError) return this.status; // tekrar tekrar require deneme
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        this.mod = require('uiohook-napi') as UiohookModule;
      } catch (err) {
        this.loadError = err instanceof Error ? err.message : String(err);
        log('hook: uiohook-napi yüklenemedi', this.loadError);
        this.setStatus({ state: 'error', code: 'load-failed', message: this.loadError });
        return this.status;
      }
      const u = this.mod.uIOhook;
      u.on('keydown', (e) => {
        this.eventCount++;
        this.emit('keydown', e.keycode, Date.now());
      });
      u.on('keyup', (e) => this.emit('keyup', e.keycode, Date.now()));
      u.on('mousedown', (e) => {
        this.eventCount++;
        this.emit('mousedown', e.button, Date.now());
      });
    }
    try {
      this.mod.uIOhook.start();
      this.nativeRunning = true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log('hook: start başarısız', message);
      // macOS: libuiohook Erişilebilirlik izni yoksa "Failed to enable access for assistive devices" fırlatır
      if (/assistive|accessibility/i.test(message) || this.accessibilityTrusted() === false) {
        // Sistem diyaloğunu bir kez tetikle: macOS uygulamayı Erişilebilirlik listesine kendisi ekler,
        // kullanıcıya yalnızca anahtarı açmak kalır.
        if (process.platform === 'darwin' && !this.promptedAccessibility) {
          this.promptedAccessibility = true;
          try {
            systemPreferences.isTrustedAccessibilityClient(true);
          } catch {
            /* diyalog açılamazsa el ile ekleme yolu zaten mesajda */
          }
        }
        this.setStatus({ state: 'no-permission', code: 'need-accessibility' });
      } else {
        this.setStatus({ state: 'error', message });
      }
      return this.status;
    }
    const trusted = this.accessibilityTrusted();
    if (trusted === false) {
      this.setStatus({ state: 'no-permission', code: 'need-permissions' });
    } else {
      this.setStatus({ state: 'running', eventsSeen: this.eventCount > 0 });
    }
    log('hook: başladı', { accessibilityTrusted: trusted });
    return this.status;
  }

  stop(): void {
    if (!this.nativeRunning) return;
    try {
      this.mod?.uIOhook.stop();
    } catch (err) {
      log('hook: stop hatası', String(err));
    }
    this.nativeRunning = false;
    this.setStatus({ state: 'stopped' });
  }

  /** İzin verildikten sonra çağrılır: durdur, yeniden başlat, durumu yeniden değerlendir */
  restart(): HookStatus {
    this.stop();
    return this.start();
  }

  /** Olay geliyorsa izin kesin var: durumu düzelt */
  noteEventSeen(): void {
    if (this.status.state === 'no-permission' || (this.status.state === 'running' && !this.status.eventsSeen)) {
      log('hook: ilk olay görüldü, izin çalışıyor');
      this.setStatus({ state: 'running', eventsSeen: true });
    }
  }

  private setStatus(s: HookStatus): void {
    this.status = s;
    this.emit('status', s);
  }
}
