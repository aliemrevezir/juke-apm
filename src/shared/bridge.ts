/**
 * The contract between the UI and the app backend, exposed to the renderer as `window.lolapm`.
 *
 * Today the Electron preload implements it over IPC and `src/renderer/mock.ts` implements it for the
 * browser-only dev mode. A Tauri implementation (invoke/listen) will implement the same interface, so views
 * and components never depend on which runtime they run in. See docs/tauri-migration-plan.md, section 4.4.
 */
import type { AppState, ClickCounts, HookStatus, MatchRecord, MatchSummary, Settings } from './types';
import type { UpdateStatus } from './update';

export interface KeyTotals {
  keyCounts: Record<string, number>;
  clicks: ClickCounts;
  games: number;
}

export interface Toast {
  kind: 'ok' | 'info' | 'warn';
  text: string;
}

export interface AppInfo {
  version: string;
  logPath: string;
  userData: string;
  /** What the app runs on: "Electron 45.2.2", or "Tauri 2.13.1 · WebView 620.1" */
  runtime: string;
  platform: string;
  /** Overlay toggle shortcut; registered=false means another app already holds it */
  overlayHotkey?: { label: string; registered: boolean };
}

/** Removes the listener that an `onX` subscription added. */
export type Unsubscribe = () => void;

export interface LolApmApi {
  getState(): Promise<AppState>;
  onState(cb: (s: AppState) => void): Unsubscribe;
  onSessionChanged(cb: () => void): Unsubscribe;
  onMatchesChanged(cb: () => void): Unsubscribe;
  onSettingsChanged(cb: (s: Settings) => void): Unsubscribe;
  onHookStatus(cb: (s: HookStatus) => void): Unsubscribe;
  onLiveClientStatus(cb: () => void): Unsubscribe;
  onToast(cb: (t: Toast) => void): Unsubscribe;

  listMatches(): Promise<MatchSummary[]>;
  getMatch(id: string): Promise<MatchRecord | null>;
  deleteMatch(id: string): Promise<boolean>;
  openMatchesFolder(): Promise<string>;
  keyTotals(): Promise<KeyTotals>;
  exportMatchCsv(id: string, kind: 'timeline' | 'keys'): Promise<boolean>;
  exportAllCsv(): Promise<boolean>;
  /** Writes the share card (PNG data URL) to disk through a save dialog */
  saveShareCard(id: string, pngDataUrl: string): Promise<boolean>;

  startManual(): Promise<boolean>;
  stopManual(): Promise<boolean>;

  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;

  restartHook(): Promise<HookStatus>;
  /** macOS: opens the Accessibility list in System Settings, in the Tauri app with the icon to drag into it */
  openPermissionSettings(): Promise<void>;
  appInfo(): Promise<AppInfo>;
  openLog(): Promise<void>;

  getUpdateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  /** Opens the new version's installer download in the browser */
  downloadUpdate(): Promise<boolean>;
  openUpdateNotes(): Promise<void>;
  onUpdateStatus(cb: (s: UpdateStatus) => void): Unsubscribe;
}

/**
 * Event names pushed from the backend to the renderer. They stay the same in every runtime (Electron IPC
 * channels today, Tauri event names later).
 */
export const BRIDGE_EVENTS = [
  'state:update',
  'session:changed',
  'matches:changed',
  'settings:changed',
  'hook:status',
  'liveclient:status',
  'update:status',
  'toast'
] as const;

export type BridgeEvent = (typeof BRIDGE_EVENTS)[number];
