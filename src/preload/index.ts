import { contextBridge, ipcRenderer } from 'electron';
import type { BridgeEvent, LolApmApi, Toast } from '@shared/bridge';
import type { AppState, HookStatus, Settings } from '@shared/types';
import type { UpdateStatus } from '@shared/update';

function on<T>(channel: BridgeEvent, cb: (payload: T) => void): () => void {
  const handler = (_e: unknown, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: LolApmApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (cb) => on<AppState>('state:update', cb),
  onSessionChanged: (cb) => on<void>('session:changed', cb),
  onMatchesChanged: (cb) => on<void>('matches:changed', cb),
  onSettingsChanged: (cb) => on<Settings>('settings:changed', cb),
  onHookStatus: (cb) => on<HookStatus>('hook:status', cb),
  onLiveClientStatus: (cb) => on<void>('liveclient:status', cb),
  onToast: (cb) => on<Toast>('toast', cb),

  listMatches: () => ipcRenderer.invoke('matches:list'),
  getMatch: (id) => ipcRenderer.invoke('matches:get', id),
  deleteMatch: (id) => ipcRenderer.invoke('matches:delete', id),
  openMatchesFolder: () => ipcRenderer.invoke('matches:openFolder'),
  keyTotals: () => ipcRenderer.invoke('matches:keyTotals'),
  exportMatchCsv: (id, kind) => ipcRenderer.invoke('matches:exportCsv', id, kind),
  exportAllCsv: () => ipcRenderer.invoke('matches:exportAllCsv'),
  saveShareCard: (id, pngDataUrl) => ipcRenderer.invoke('matches:saveShareCard', id, pngDataUrl),

  startManual: () => ipcRenderer.invoke('session:startManual'),
  stopManual: () => ipcRenderer.invoke('session:stopManual'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),

  restartHook: () => ipcRenderer.invoke('hook:restart'),
  openPermissionSettings: (pane) => ipcRenderer.invoke('hook:openPermissionSettings', pane),
  appInfo: () => ipcRenderer.invoke('app:info'),
  openLog: () => ipcRenderer.invoke('app:openLog'),

  getUpdateStatus: () => ipcRenderer.invoke('update:get'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  openUpdateNotes: () => ipcRenderer.invoke('update:openNotes'),
  onUpdateStatus: (cb) => on<UpdateStatus>('update:status', cb)
};

contextBridge.exposeInMainWorld('lolapm', api);
