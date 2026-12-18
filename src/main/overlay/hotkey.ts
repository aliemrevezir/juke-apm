import { OVERLAY_HOTKEY } from '@shared/overlay/hotkey';

/** Electron globalShortcut'ın kullandığımız kısmı (testte sahtesi verilir) */
export interface ShortcutApi {
  register: (accelerator: string, callback: () => void) => boolean;
  unregister: (accelerator: string) => void;
}

/** Tuş basılı kalırsa macOS tekrar olayı gönderebilir; bu aralıktaki basışlar yok sayılır */
export const TOGGLE_DEBOUNCE_MS = 400;

export interface HotkeyHandle {
  registered: boolean;
  dispose: () => void;
}

/**
 * Overlay aç/kapa kısayolunu sistem genelinde kaydeder (LoL öndeyken de çalışır).
 * Kayıt başarısızsa (başka uygulama almış) uygulama çalışmaya devam eder; sonucu döndürür.
 */
export function registerOverlayHotkey(api: ShortcutApi, onToggle: () => void, now: () => number = Date.now): HotkeyHandle {
  let last = -Infinity;
  let registered = false;
  try {
    registered = api.register(OVERLAY_HOTKEY, () => {
      const t = now();
      if (t - last < TOGGLE_DEBOUNCE_MS) return;
      last = t;
      onToggle();
    });
  } catch {
    registered = false;
  }
  return {
    registered,
    dispose: () => {
      if (registered) api.unregister(OVERLAY_HOTKEY);
      registered = false;
    }
  };
}
