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
      // No Tauri implementation yet (docs/tauri-migration-plan.md, phase 2): use the mock so the UI still loads.
      console.warn('[bridge] Tauri runtime detected but no Tauri bridge is installed yet; using the mock.');
      await import('../mock');
      return 'mock';
    case 'mock':
      await import('../mock');
      return kind;
  }
}
