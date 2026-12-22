import { detectBridge, type BridgeGlobals, type BridgeKind } from './detect';

/**
 * Makes sure `window.lolapm` exists before React mounts, and reports which implementation it is.
 * Both entry points (main window and overlay) call this first.
 */
export async function installBridge(): Promise<BridgeKind> {
  const kind = detectBridge(window as unknown as BridgeGlobals);
  switch (kind) {
    case 'electron':
      // The preload already exposed window.lolapm.
      return kind;
    case 'tauri':
      await import('./tauri');
      return kind;
    case 'mock':
      await import('../mock');
      return kind;
  }
}
