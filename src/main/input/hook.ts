import { EventEmitter } from 'node:events';
import { systemPreferences } from 'electron';
import type { HookStatus } from '@shared/types';
import { log } from '../log';

type UiohookModule = typeof import('uiohook-napi');

export interface InputHookOptions {
  platform?: NodeJS.Platform;
  /** Loads the native module (lazy, so the app still opens when it cannot be loaded) */
  load?: () => UiohookModule;
}

/**
 * Wrapper around uiohook-napi.
 *
 * The native hook is started once and stays up until the app quits; start()/stop() only decide whether its
 * events are passed on. Cycling the native hook between matches is not safe on macOS: both native calls block the
 * main thread until the hook thread answers, while the hook thread itself waits on the main thread for every key
 * press (libuiohook uses dispatch_sync on the main queue). When the two meet, the whole app freezes.
 *
 * Event times use Date.now(), because libuiohook's own time field is not epoch based on every platform.
 */
export class InputHook extends EventEmitter {
  private mod: UiohookModule | null = null;
  private loadError: string | null = null;
  private promptedAccessibility = false;
  /** The native hook is up */
  private nativeRunning = false;
  /** Any event arrived since the native hook came up, passed on or not: proves the permissions work */
  private nativeSeen = false;
  /** Events are passed on */
  private listening = false;
  private status: HookStatus = { state: 'stopped' };
  private eventCount = 0;
  private readonly platform: NodeJS.Platform;
  private readonly load: () => UiohookModule;

  constructor(opts: InputHookOptions = {}) {
    super();
    this.platform = opts.platform ?? process.platform;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    this.load = opts.load ?? (() => require('uiohook-napi') as UiohookModule);
  }

  getStatus(): HookStatus {
    return this.status;
  }

  getEventCount(): number {
    return this.eventCount;
  }

  isRunning(): boolean {
    return this.listening;
  }

  /** macOS: Erişilebilirlik güvenilir mi (Giriş İzleme için doğrudan API yok) */
  accessibilityTrusted(): boolean | null {
    if (this.platform !== 'darwin') return null;
    try {
      return systemPreferences.isTrustedAccessibilityClient(false);
    } catch {
      return null;
    }
  }

  start(): HookStatus {
    if (this.listening) return this.status;
    if (this.nativeRunning) return this.listen();
    if (!this.mod) {
      if (this.loadError) return this.status; // tekrar tekrar require deneme
      try {
        this.mod = this.load();
      } catch (err) {
        this.loadError = err instanceof Error ? err.message : String(err);
        log('hook: uiohook-napi yüklenemedi', this.loadError);
        this.setStatus({ state: 'error', code: 'load-failed', message: this.loadError });
        return this.status;
      }
      const u = this.mod.uIOhook;
      u.on('keydown', (e) => {
        this.nativeSeen = true;
        if (!this.listening) return;
        this.eventCount++;
        this.emit('keydown', e.keycode, Date.now());
      });
      u.on('keyup', (e) => {
        if (this.listening) this.emit('keyup', e.keycode, Date.now());
      });
      u.on('mousedown', (e) => {
        this.nativeSeen = true;
        if (!this.listening) return;
        this.eventCount++;
        this.emit('mousedown', e.button, Date.now());
      });
    }
    // Without the permission the native start is bound to fail; do not enter it at all
    if (this.accessibilityTrusted() === false) return this.needAccessibility();
    try {
      this.mod.uIOhook.start();
      this.nativeRunning = true;
      this.nativeSeen = false;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log('hook: start başarısız', message);
      // macOS: without the Accessibility permission libuiohook throws "Failed to enable access for assistive devices"
      if (/assistive|accessibility/i.test(message)) return this.needAccessibility();
      this.setStatus({ state: 'error', message });
      return this.status;
    }
    return this.listen();
  }

  /** Stops passing events on. The native hook stays up, see the class comment. */
  stop(): void {
    if (!this.listening) return;
    this.listening = false;
    this.setStatus({ state: 'stopped' });
  }

  /**
   * "Restart listener" button, used after granting a permission. The native hook is cycled only when it has
   * delivered nothing so far; a hook that works is left alone.
   */
  restart(): HookStatus {
    this.stop();
    if (this.nativeRunning && !this.nativeSeen) this.stopNative();
    return this.start();
  }

  /** App is quitting: take the native hook down */
  shutdown(): void {
    this.stop();
    this.stopNative();
  }

  private stopNative(): void {
    if (!this.nativeRunning) return;
    try {
      this.mod?.uIOhook.stop();
    } catch (err) {
      log('hook: stop hatası', String(err));
    }
    this.nativeRunning = false;
    this.nativeSeen = false;
  }

  private listen(): HookStatus {
    this.listening = true;
    const trusted = this.accessibilityTrusted();
    if (trusted === false) {
      this.setStatus({ state: 'no-permission', code: 'need-permissions' });
    } else {
      this.setStatus({ state: 'running', eventsSeen: this.nativeSeen });
    }
    log('hook: başladı', { accessibilityTrusted: trusted });
    return this.status;
  }

  private needAccessibility(): HookStatus {
    // Trigger the system dialog once: macOS then adds the app to the Accessibility list by itself
    // and the user only has to flip the switch.
    if (this.platform === 'darwin' && !this.promptedAccessibility) {
      this.promptedAccessibility = true;
      try {
        systemPreferences.isTrustedAccessibilityClient(true);
      } catch {
        /* the message already explains how to add the app by hand */
      }
    }
    if (this.status.state !== 'no-permission') log('hook: Accessibility permission missing, not started');
    this.setStatus({ state: 'no-permission', code: 'need-accessibility' });
    return this.status;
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
