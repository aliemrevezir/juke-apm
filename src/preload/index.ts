import { contextBridge, ipcRenderer } from 'electron';
import type { AppState, ClickCounts, HookStatus, MatchRecord, MatchSummary, Settings } from '@shared/types';
import type { UpdateStatus } from '@shared/update';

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
  electron: string;
  platform: string;
  /** Overlay aç/kapa kısayolu; registered=false ise başka uygulama almış */
  overlayHotkey?: { label: string; registered: boolean };
}

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_e: unknown, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api = {
  getState: (): Promise<AppState> => ipcRenderer.invoke('state:get'),
  onState: (cb: (s: AppState) => void) => on<AppState>('state:update', cb),
  onSessionChanged: (cb: () => void) => on<void>('session:changed', cb),
  onMatchesChanged: (cb: () => void) => on<void>('matches:changed', cb),
  onSettingsChanged: (cb: (s: Settings) => void) => on<Settings>('settings:changed', cb),
  onHookStatus: (cb: (s: HookStatus) => void) => on<HookStatus>('hook:status', cb),
  onLiveClientStatus: (cb: () => void) => on<void>('liveclient:status', cb),
  onToast: (cb: (t: Toast) => void) => on<Toast>('toast', cb),

  listMatches: (): Promise<MatchSummary[]> => ipcRenderer.invoke('matches:list'),
  getMatch: (id: string): Promise<MatchRecord | null> => ipcRenderer.invoke('matches:get', id),
  deleteMatch: (id: string): Promise<boolean> => ipcRenderer.invoke('matches:delete', id),
  openMatchesFolder: (): Promise<string> => ipcRenderer.invoke('matches:openFolder'),
  keyTotals: (): Promise<KeyTotals> => ipcRenderer.invoke('matches:keyTotals'),
  exportMatchCsv: (id: string, kind: 'timeline' | 'keys'): Promise<boolean> => ipcRenderer.invoke('matches:exportCsv', id, kind),
  exportAllCsv: (): Promise<boolean> => ipcRenderer.invoke('matches:exportAllCsv'),
  /** Paylaşım kartını (PNG data URL) kaydetme penceresiyle diske yazar */
  saveShareCard: (id: string, pngDataUrl: string): Promise<boolean> => ipcRenderer.invoke('matches:saveShareCard', id, pngDataUrl),

  startManual: (): Promise<boolean> => ipcRenderer.invoke('session:startManual'),
  stopManual: (): Promise<boolean> => ipcRenderer.invoke('session:stopManual'),

  getSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke('settings:update', patch),

  restartHook: (): Promise<HookStatus> => ipcRenderer.invoke('hook:restart'),
  openPermissionSettings: (pane: 'input' | 'accessibility'): Promise<void> => ipcRenderer.invoke('hook:openPermissionSettings', pane),
  appInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),
  openLog: (): Promise<void> => ipcRenderer.invoke('app:openLog'),

  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:get'),
  checkForUpdates: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:check'),
  /** Yeni sürümün kurulum dosyasını tarayıcıda indirir */
  downloadUpdate: (): Promise<boolean> => ipcRenderer.invoke('update:download'),
  openUpdateNotes: (): Promise<void> => ipcRenderer.invoke('update:openNotes'),
  onUpdateStatus: (cb: (s: UpdateStatus) => void) => on<UpdateStatus>('update:status', cb)
};

export type LolApmApi = typeof api;

contextBridge.exposeInMainWorld('lolapm', api);
