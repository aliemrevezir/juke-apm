/**
 * `window.lolapm` on top of Tauri invoke/listen (docs/tauri-migration-plan.md, section 4.4).
 *
 * Covered so far: the read path (phase 2), live counting from the Rust core, manual sessions and the
 * input permission flow (phase 3), automatic recording, deleting matches and changing settings (phase 4), overlay and shortcut (phase 5).
 * Everything else answers like an idle app until the phase that ports it; those methods are marked "phase N".
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AppInfo, BridgeEvent, KeyTotals, LolApmApi, Unsubscribe } from '@shared/bridge';
import type { AppState, HookStatus, MatchRecord, MatchSummary, Settings } from '@shared/types';
import type { UpdateStatus } from '@shared/update';
import { translateToast, type CoreToast } from './toast';

/** Subscribes to a backend event; the returned function also works before `listen` has resolved. */
function on<T>(event: BridgeEvent, cb: (payload: T) => void): Unsubscribe {
  let stopped = false;
  let unlisten: (() => void) | null = null;
  void listen<T>(event, (e) => cb(e.payload)).then((fn) => {
    if (stopped) fn();
    else unlisten = fn;
  });
  return () => {
    stopped = true;
    unlisten?.();
  };
}

let version = '';
const updateStatus = async (): Promise<UpdateStatus> => {
  version ||= (await invoke<AppInfo>('app_info')).version;
  return { state: 'idle', current: version };
};

const api: LolApmApi = {
  getState: () => invoke<AppState>('state_get'),
  onState: (cb) => on<AppState>('state:update', cb),
  onSessionChanged: (cb) => on<void>('session:changed', cb),
  onMatchesChanged: (cb) => on<void>('matches:changed', cb),
  onSettingsChanged: (cb) => on<Settings>('settings:changed', cb),
  onHookStatus: (cb) => on<HookStatus>('hook:status', cb),
  onLiveClientStatus: (cb) => on<void>('liveclient:status', cb),
  onToast: (cb) => on<CoreToast>('toast', (raw) => cb(translateToast(raw))),

  listMatches: () => invoke<MatchSummary[]>('matches_list'),
  getMatch: (id) => invoke<MatchRecord | null>('matches_get', { id }),
  deleteMatch: (id) => invoke<boolean>('matches_delete', { id }),
  openMatchesFolder: () => invoke<string>('matches_open_folder'),
  keyTotals: () => invoke<KeyTotals>('matches_key_totals'),
  exportMatchCsv: async () => false, // phase 6
  exportAllCsv: async () => false, // phase 6
  saveShareCard: async () => false, // phase 6

  startManual: () => invoke<boolean>('session_start_manual'),
  stopManual: () => invoke<boolean>('session_stop_manual'),

  getSettings: () => invoke<Settings>('settings_get'),
  updateSettings: (patch) => invoke<Settings>('settings_update', { patch }),

  restartHook: () => invoke<HookStatus>('hook_restart'),
  openPermissionSettings: (pane) => invoke<void>('hook_open_permission_settings', { pane }),
  appInfo: () => invoke<AppInfo>('app_info'),
  openLog: () => invoke<void>('app_open_log'),

  getUpdateStatus: updateStatus, // phase 6
  checkForUpdates: updateStatus, // phase 6
  downloadUpdate: async () => false, // phase 6
  openUpdateNotes: async () => undefined, // phase 6
  onUpdateStatus: (cb) => on<UpdateStatus>('update:status', cb)
};

window.lolapm = api;
