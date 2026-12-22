/**
 * `window.lolapm` on top of Tauri invoke/listen (docs/tauri-migration-plan.md, section 4.4).
 *
 * CSV files are built here with `src/shared/csv.ts`; the Rust side only asks where to save them and writes.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { matchesCsv, keysCsv, matchTimelineCsv } from '@shared/csv';
import { t } from '@shared/i18n';
import { shareCardFileName } from '@shared/shareCard';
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

const getMatch = (id: string): Promise<MatchRecord | null> => invoke('matches_get', { id });
const listMatches = (): Promise<MatchSummary[]> => invoke('matches_list');
/** false: cancelled, or failed with a toast from the core */
const saveCsv = (fileName: string, content: string): Promise<boolean> => invoke('save_csv', { fileName, content });

const api: LolApmApi = {
  getState: () => invoke<AppState>('state_get'),
  onState: (cb) => on<AppState>('state:update', cb),
  onSessionChanged: (cb) => on<void>('session:changed', cb),
  onMatchesChanged: (cb) => on<void>('matches:changed', cb),
  onSettingsChanged: (cb) => on<Settings>('settings:changed', cb),
  onHookStatus: (cb) => on<HookStatus>('hook:status', cb),
  onLiveClientStatus: (cb) => on<void>('liveclient:status', cb),
  onToast: (cb) => on<CoreToast>('toast', (raw) => cb(translateToast(raw))),

  listMatches,
  getMatch,
  deleteMatch: (id) => invoke<boolean>('matches_delete', { id }),
  openMatchesFolder: () => invoke<string>('matches_open_folder'),
  keyTotals: () => invoke<KeyTotals>('matches_key_totals'),
  exportMatchCsv: async (id, kind) => {
    const rec = await getMatch(id);
    if (!rec) return false;
    return saveCsv(`${rec.id}-${kind}.csv`, kind === 'keys' ? keysCsv(rec) : matchTimelineCsv(rec));
  },
  exportAllCsv: async () => saveCsv(t('csv.allFile'), matchesCsv(await listMatches())),
  saveShareCard: async (id, pngDataUrl) => {
    const rec = await getMatch(id);
    if (!rec) return false;
    const fileName = shareCardFileName(rec.game?.champion ?? null, new Date(rec.startedAt));
    return invoke<boolean>('matches_save_share_card', { id, fileName, pngDataUrl });
  },

  startManual: () => invoke<boolean>('session_start_manual'),
  stopManual: () => invoke<boolean>('session_stop_manual'),

  getSettings: () => invoke<Settings>('settings_get'),
  updateSettings: (patch) => invoke<Settings>('settings_update', { patch }),

  restartHook: () => invoke<HookStatus>('hook_restart'),
  openPermissionSettings: (pane) => invoke<void>('hook_open_permission_settings', { pane }),
  appInfo: () => invoke<AppInfo>('app_info'),
  openLog: () => invoke<void>('app_open_log'),

  getUpdateStatus: () => invoke<UpdateStatus>('update_get'),
  checkForUpdates: () => invoke<UpdateStatus>('update_check'),
  downloadUpdate: () => invoke<boolean>('update_download'),
  openUpdateNotes: () => invoke<void>('update_open_notes'),
  onUpdateStatus: (cb) => on<UpdateStatus>('update:status', cb)
};

window.lolapm = api;
