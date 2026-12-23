import { expect, it } from 'vitest';
import { OVERLAY_HOTKEY, overlayHotkeyLabel } from '../overlay/hotkey';
import { DICTS, LANGS, type MessageKey } from './index';

/** Strings the Rust core shows itself (src-tauri/src/i18n.rs). Everything else is translated in the renderer. */
const KEYS: MessageKey[] = ['tray.open', 'tray.overlay', 'tray.quit', 'tray.recording', 'permission.dragTitle', 'permission.dragHint', 'permission.close'];

// Written by `npm test -- -u`; without -u a stale file fails here
it('src-tauri/gen/i18n.json matches the dictionaries and the overlay shortcut', async () => {
  const data = {
    hotkey: { accelerator: OVERLAY_HOTKEY, mac: overlayHotkeyLabel(true), other: overlayHotkeyLabel(false) },
    ...Object.fromEntries(LANGS.map((lang) => [lang, Object.fromEntries(KEYS.map((k) => [k, DICTS[lang][k]]))]))
  };
  await expect(`${JSON.stringify(data, null, 2)}\n`).toMatchFileSnapshot('../../../src-tauri/gen/i18n.json');
});
