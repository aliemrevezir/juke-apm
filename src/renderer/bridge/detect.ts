/** Which implementation of `window.lolapm` the renderer should use. */
export type BridgeKind = 'tauri' | 'electron' | 'mock';

/** The globals each runtime leaves on `window` before the page's scripts run. */
export interface BridgeGlobals {
  /** Set by the Tauri webview */
  __TAURI_INTERNALS__?: unknown;
  /** Set by the Electron preload through contextBridge */
  lolapm?: unknown;
}

/**
 * Tauri wins over Electron, and with neither the UI falls back to the in-browser mock (`npm run dev:browser`).
 * Kept free of DOM and imports so it can be unit-tested under Node.
 */
export function detectBridge(w: BridgeGlobals): BridgeKind {
  if (w.__TAURI_INTERNALS__) return 'tauri';
  if (w.lolapm) return 'electron';
  return 'mock';
}
