/**
 * `window.lolapm` on top of Tauri invoke/listen (docs/tauri-migration-plan.md, section 4.4).
 *
 * Phase 2 covers the read path: settings, match list and records, key totals, app info, opening the matches
 * folder and the log. Everything else answers like an idle app (no live counting, nothing written) until
 * the phase that ports it; those methods are marked "phase N".
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AppInfo, BridgeEvent, KeyTotals, LolApmApi, Unsubscribe } from '@shared/bridge';
import type { AppState, HookStatus, MatchRecord, MatchSummary, Settings } from '@shared/types';
import type { UpdateStatus } from '@shared/update';
import { MetricsEngine } from '@shared/metrics/engine';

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

const idleEngine = new MetricsEngine();

/** What an app that is not listening and not in a match reports (phase 3 replaces it with the Rust core). */
async function idleState(): Promise<AppState> {
  return {
    live: idleEngine.tick(Date.now()),
    hook: { state: 'stopped' },
    liveClient: { inGame: false, lastError: null, game: null },
    focus: { known: false, isLoL: false, app: '' },
    focusPaused: false,
    settings: await invoke<Settings>('settings_get')
  };
}

let version = '';
const updateStatus = async (): Promise<UpdateStatus> => {
  version ||= (await invoke<AppInfo>('app_info')).version;
  return { state: 'idle', current: version };
};

const api: LolApmApi = {
  getState: idleState, // phase 3
  onState: (cb) => on<AppState>('state:update', cb),
  onSessionChanged: (cb) => on<void>('session:changed', cb),
  onMatchesChanged: (cb) => on<void>('matches:changed', cb),
  onSettingsChanged: (cb) => on<Settings>('settings:changed', cb),
  onHookStatus: (cb) => on<HookStatus>('hook:status', cb),
  onLiveClientStatus: (cb) => on<void>('liveclient:status', cb),
  onToast: (cb) => on('toast', cb),

  listMatches: () => invoke<MatchSummary[]>('matches_list'),
  getMatch: (id) => invoke<MatchRecord | null>('matches_get', { id }),
  deleteMatch: async () => false, // phase 4
  openMatchesFolder: () => invoke<string>('matches_open_folder'),
  keyTotals: () => invoke<KeyTotals>('matches_key_totals'),
  exportMatchCsv: async () => false, // phase 6
  exportAllCsv: async () => false, // phase 6
  saveShareCard: async () => false, // phase 6

  startManual: async () => false, // phase 3
  stopManual: async () => false, // phase 3

  getSettings: () => invoke<Settings>('settings_get'),
  // phase 4: read-only until then, so the stored settings are returned unchanged
  updateSettings: () => invoke<Settings>('settings_get'),

  restartHook: async () => ({ state: 'stopped' }), // phase 3
  openPermissionSettings: async () => undefined, // phase 3
  appInfo: () => invoke<AppInfo>('app_info'),
  openLog: () => invoke<void>('app_open_log'),

  getUpdateStatus: updateStatus, // phase 6
  checkForUpdates: updateStatus, // phase 6
  downloadUpdate: async () => false, // phase 6
  openUpdateNotes: async () => undefined, // phase 6
  onUpdateStatus: (cb) => on<UpdateStatus>('update:status', cb)
};

window.lolapm = api;
