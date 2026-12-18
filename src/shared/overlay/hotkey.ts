/**
 * Overlay'i maç içinde açıp kapatan genel kısayol. LoL'ün varsayılan kısayollarıyla çakışmaz
 * (Ctrl+sayı yetenek yükseltme, Shift kendine kullanım; Ctrl+Shift+O boş).
 */
export const OVERLAY_HOTKEY = 'Control+Shift+O';

export function overlayHotkeyLabel(isMac: boolean): string {
  return isMac ? '⌃⇧O' : 'Ctrl+Shift+O';
}
