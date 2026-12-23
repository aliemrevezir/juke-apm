/**
 * Makes sure `window.lolapm` exists before React mounts: the app's own bridge, or the mock in a plain browser
 * (`npm run dev:browser`). Both entry points (main window and overlay) call this first.
 */
export async function installBridge(): Promise<void> {
  if ('__TAURI_INTERNALS__' in window) await import('./tauri');
  else await import('../mock');
}
