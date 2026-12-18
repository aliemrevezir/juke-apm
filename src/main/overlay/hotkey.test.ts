import { describe, expect, it } from 'vitest';
import { OVERLAY_HOTKEY } from '@shared/overlay/hotkey';
import { TOGGLE_DEBOUNCE_MS, registerOverlayHotkey, type ShortcutApi } from './hotkey';

function fakeApi(result: boolean | 'throw' = true) {
  const handlers = new Map<string, () => void>();
  const api: ShortcutApi = {
    register: (acc, cb) => {
      if (result === 'throw') throw new Error('kayıtlı değil');
      if (result) handlers.set(acc, cb);
      return result;
    },
    unregister: (acc) => void handlers.delete(acc)
  };
  return { api, press: () => handlers.get(OVERLAY_HOTKEY)?.(), handlers };
}

describe('registerOverlayHotkey', () => {
  it('Ctrl+Shift+O kaydeder, basınca bir kez değiştirir', () => {
    const { api, press, handlers } = fakeApi();
    let toggles = 0;
    const t = 1_000;
    const h = registerOverlayHotkey(api, () => toggles++, () => t);
    expect(h.registered).toBe(true);
    expect([...handlers.keys()]).toEqual([OVERLAY_HOTKEY]);
    press();
    expect(toggles).toBe(1);
  });

  it('basılı tutunca gelen tekrarlar kapat-aç titremesi yapmaz', () => {
    const { api, press } = fakeApi();
    let toggles = 0;
    let t = 1_000;
    registerOverlayHotkey(api, () => toggles++, () => t);
    press();
    t += TOGGLE_DEBOUNCE_MS - 50;
    press();
    expect(toggles).toBe(1);
    t += 100;
    press();
    expect(toggles).toBe(2);
  });

  it('başka uygulama kısayolu aldıysa ya da kayıt hata verirse registered=false döner, çökmez', () => {
    expect(registerOverlayHotkey(fakeApi(false).api, () => {}).registered).toBe(false);
    expect(registerOverlayHotkey(fakeApi('throw').api, () => {}).registered).toBe(false);
  });

  it('dispose kısayolu bırakır', () => {
    const { api, handlers } = fakeApi();
    const h = registerOverlayHotkey(api, () => {});
    h.dispose();
    expect(handlers.size).toBe(0);
  });
});
