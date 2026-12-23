import { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, shell, type MenuItemConstructorOptions } from 'electron';
import { dirname, join } from 'node:path';
import { writeFileSync } from 'node:fs';
import type { AppState, GameInfo, MatchSummary, Settings } from '@shared/types';
import { MetricsEngine } from '@shared/metrics/engine';
import { keysCsv, matchTimelineCsv, matchesCsv } from '@shared/csv';
import { shareCardEventProps, shareCardFileName } from '@shared/shareCard';
import { InputHook } from './input/hook';
import { FocusWatcher } from './input/focus';
import { LiveClientPoller } from './liveclient/poller';
import { MatchStore, SettingsStore } from './storage/store';
import { SessionManager } from './session/manager';
import { ResultResolver } from './lcu/resolver';
import { OverlayWindow } from './overlay/window';
import { VisibilityGate, shouldShowOverlay } from './overlay/visibility';
import { registerOverlayHotkey } from './overlay/hotkey';
import { OVERLAY_HOTKEY, overlayHotkeyLabel } from '@shared/overlay/hotkey';
import { initLog, log } from './log';
import { migrateLegacyData } from './migrate';
import { Analytics, loadOrCreateDistinctId, recordAppVersion } from './analytics';
import { TRAY_ICON_16, TRAY_ICON_32 } from './trayIcon';
import { shouldStartHidden } from './startup';
import { isLang, setLang, t } from '@shared/i18n';
import { isTrustedReleaseUrl, type UpdateStatus } from '@shared/update';
import { UpdateChecker } from './update';

const isDev = !app.isPackaged;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
/** Tepsi menüsündeki overlay onay kutusu (ayar yüklendikten sonra main() kurar) */
let trayOverlayItem: (() => MenuItemConstructorOptions) | null = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (settings) showWindow();
  });
  app.whenReady().then(main).catch((e) => {
    console.error(e);
    app.quit();
  });
}

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 820,
    minHeight: 560,
    title: 'Juke APM',
    backgroundColor: '#18181a',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 14 },
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.once('ready-to-show', () => w.show());
  w.on('close', (e) => {
    if (!quitting && settings.get().keepRunningInTray) {
      e.preventDefault();
      w.hide();
    }
  });
  w.on('closed', () => {
    win = null;
  });
  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    void w.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void w.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return w;
}

function showWindow(): void {
  // Gizli başlatmada gizlenen Dock simgesi pencereyle birlikte geri gelsin
  if (process.platform === 'darwin') void app.dock?.show();
  if (!win) win = createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

let settings: SettingsStore;

async function main(): Promise<void> {
  // "Juke APM" adıyla biriken veriyi bir kez yeni klasöre taşı (initLog klasörü oluşturmadan önce)
  const migration = app.isPackaged ? migrateLegacyData(app.getPath('userData'), join(dirname(app.getPath('userData')), 'lol-apm-cpc')) : 'skipped';
  const logPath = initLog();
  if (migration !== 'skipped') log('eski veri taşıma', migration);
  log('app start', { version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') });
  const userData = app.getPath('userData');
  settings = new SettingsStore(userData);
  setLang(settings.get().language);
  const analytics = new Analytics({
    distinctId: loadOrCreateDistinctId(userData),
    // Geliştirme çalıştırmaları (npm run dev) gönderim yapmaz; denemek için JUKE_ANALYTICS=1
    isEnabled: () => (app.isPackaged || process.env.JUKE_ANALYTICS === '1') && settings.get().analytics,
    baseProps: { app_version: app.getVersion(), platform: process.platform, arch: process.arch, packaged: app.isPackaged }
  });
  // Kişi profilinde güncel sürüm ($set) ve ilk görülen sürüm ($set_once): PostHog'da "hangi sürümde" kırılımı için
  const version = recordAppVersion(userData, app.getVersion());
  if (version.changed) log('sürüm değişti', { from: version.previous, to: app.getVersion() });
  analytics.capture('app_opened', {
    $set: { app_version: app.getVersion(), platform: process.platform, arch: process.arch },
    $set_once: { first_seen_version: version.previous ?? app.getVersion() }
  });
  if (version.changed) analytics.capture('app_updated', { from_version: version.previous, to_version: app.getVersion() });
  const store = new MatchStore(userData);
  const engine = new MetricsEngine({ countModifiers: settings.get().countModifiers });
  const hook = new InputHook();
  const poller = new LiveClientPoller();
  const focus = new FocusWatcher();
  const sessions = new SessionManager(engine, store, settings, poller, hook, app.getVersion(), focus);
  // GameEnd kaçırılırsa (API hemen düştü) sonucu League Client'tan sonradan doldur
  const resolver = new ResultResolver(store);
  const overlay = new OverlayWindow(join(__dirname, '../preload/index.js'), isDev ? process.env.ELECTRON_RENDERER_URL : undefined, join(__dirname, '../renderer'));
  // Overlay: ayar açık + oyun saati akıyor (yükleme ekranında değil) + LoL önde.
  // Odak kaybında 1,5 sn beklenir (titreme olmasın); ayar kapanınca ya da maç bitince anında gizlenir.
  const overlayGate = new VisibilityGate((v) => overlay.setVisible(v));
  const applyOverlay = (): void => {
    const f = focus.getState();
    const enabled = settings.get().overlay;
    const running = poller.isRunning();
    overlayGate.set(shouldShowOverlay({ enabled, running, focusKnown: f.known, focusIsLoL: f.isLoL }), !enabled || !running);
  };
  sessions.wire();

  const getState = (): AppState => ({
    live: sessions.tick(Date.now()),
    hook: hook.getStatus(),
    liveClient: { inGame: poller.isInGame(), lastError: poller.getLastError(), game: poller.getLastInfo() },
    focus: { known: focus.getState().known, isLoL: focus.getState().isLoL, app: focus.getState().app },
    focusPaused: sessions.isFocusPaused(),
    settings: settings.get()
  });

  const broadcast = (channel: string, payload?: unknown): void => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(channel, payload);
    }
  };

  // IPC
  ipcMain.handle('state:get', () => getState());
  ipcMain.handle('matches:list', () => store.list());
  ipcMain.handle('matches:get', (_e, id: unknown) => (typeof id === 'string' ? store.get(id) : null));
  ipcMain.handle('matches:delete', (_e, id: unknown) => {
    const ok = typeof id === 'string' && store.remove(id);
    if (ok) broadcast('matches:changed');
    return ok;
  });
  ipcMain.handle('matches:openFolder', () => shell.openPath(store.getDir()));
  ipcMain.handle('matches:keyTotals', () => {
    const keyCounts: Record<string, number> = {};
    const clicks = { left: 0, right: 0, middle: 0, other: 0 };
    let games = 0;
    for (const sum of store.list()) {
      const rec = store.get(sum.id);
      if (!rec) continue;
      games++;
      for (const [k, v] of Object.entries(rec.keyCounts)) keyCounts[k] = (keyCounts[k] ?? 0) + v;
      clicks.left += rec.clicks.left;
      clicks.right += rec.clicks.right;
      clicks.middle += rec.clicks.middle;
      clicks.other += rec.clicks.other;
    }
    return { keyCounts, clicks, games };
  });
  const saveCsv = async (defaultPath: string, content: () => string): Promise<boolean> => {
    try {
      const res = await dialog.showSaveDialog({ defaultPath, filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (res.canceled || !res.filePath) return false;
      writeFileSync(res.filePath, content());
      return true;
    } catch (err) {
      log('csv dışa aktarma hatası', String(err));
      broadcast('toast', { kind: 'warn', text: t('toast.csvFailed', { error: err instanceof Error ? err.message : String(err) }) });
      return false;
    }
  };
  ipcMain.handle('matches:exportCsv', (_e, id: unknown, kind: unknown) => {
    const rec = typeof id === 'string' ? store.get(id) : null;
    if (!rec) return false;
    const k = kind === 'keys' ? 'keys' : 'timeline';
    return saveCsv(`${rec.id}-${k}.csv`, () => (k === 'keys' ? keysCsv(rec) : matchTimelineCsv(rec)));
  });
  ipcMain.handle('matches:exportAllCsv', () => saveCsv(t('csv.allFile'), () => matchesCsv(store.list())));
  const PNG_PREFIX = 'data:image/png;base64,';
  ipcMain.handle('matches:saveShareCard', async (_e, id: unknown, pngDataUrl: unknown) => {
    const rec = typeof id === 'string' ? store.get(id) : null;
    if (!rec || typeof pngDataUrl !== 'string' || !pngDataUrl.startsWith(PNG_PREFIX)) return false;
    try {
      const png = Buffer.from(pngDataUrl.slice(PNG_PREFIX.length), 'base64');
      // PNG imzası: 89 50 4E 47
      if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) return false;
      const defaultPath = join(app.getPath('pictures'), shareCardFileName(rec.game?.champion ?? null, new Date(rec.startedAt)));
      const res = await dialog.showSaveDialog({ defaultPath, filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (res.canceled || !res.filePath) return false;
      writeFileSync(res.filePath, png);
      analytics.capture('share_card_saved', shareCardEventProps(rec));
      broadcast('toast', { kind: 'ok', text: t('toast.cardSaved') });
      return true;
    } catch (err) {
      log('paylaşım kartı kaydetme hatası', String(err));
      broadcast('toast', { kind: 'warn', text: t('toast.cardFailed', { error: err instanceof Error ? err.message : String(err) }) });
      return false;
    }
  });
  ipcMain.handle('session:startManual', () => sessions.startManual());
  ipcMain.handle('session:stopManual', () => sessions.stopManual());
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:update', (_e, patch: unknown) => {
    const s = settings.update(sanitizeSettingsPatch(patch));
    setLang(s.language);
    engine.setOptions({ countModifiers: s.countModifiers });
    applyLoginItem(s.launchAtLogin);
    applyListenMode();
    applyOverlay();
    refreshTray();
    broadcast('settings:changed', s);
    return s;
  });
  ipcMain.handle('hook:restart', () => hook.restart());
  ipcMain.handle('hook:openPermissionSettings', (_e, pane: 'input' | 'accessibility') => {
    if (process.platform === 'darwin') {
      const url = pane === 'accessibility' ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility' : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent';
      return shell.openExternal(url);
    }
    return Promise.resolve();
  });
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    logPath,
    userData,
    runtime: `Electron ${process.versions.electron}`,
    platform: process.platform,
    overlayHotkey: { label: hotkeyLabel, registered: overlayHotkey.registered }
  }));
  ipcMain.handle('app:openLog', () => shell.showItemInFolder(logPath));

  // Güncelleme denetimi: yeni sürüm bulunursa pencereye bildirilir, kullanıcı indirme bağlantısını tarayıcıda açar
  const updates = new UpdateChecker({ currentVersion: app.getVersion(), platform: process.platform, arch: process.arch });
  const announcedUpdates = new Set<string>();
  updates.on('status', (s: UpdateStatus) => {
    broadcast('update:status', s);
    if (s.state === 'available' && !announcedUpdates.has(s.latest.version)) {
      announcedUpdates.add(s.latest.version);
      analytics.capture('update_available', { latest_version: s.latest.version });
    }
  });
  ipcMain.handle('update:get', () => updates.getStatus());
  ipcMain.handle('update:check', () => updates.check());
  ipcMain.handle('update:download', () => {
    const s = updates.getStatus();
    if (s.state !== 'available') return false;
    const url = isTrustedReleaseUrl(s.latest.downloadUrl) ? s.latest.downloadUrl : s.latest.pageUrl;
    if (!isTrustedReleaseUrl(url)) return false;
    analytics.capture('update_download_clicked', { latest_version: s.latest.version });
    void shell.openExternal(url);
    return true;
  });
  ipcMain.handle('update:openNotes', () => {
    const s = updates.getStatus();
    if (s.state === 'available' && isTrustedReleaseUrl(s.latest.pageUrl)) void shell.openExternal(s.latest.pageUrl);
  });

  sessions.on('changed', () => broadcast('session:changed'));
  sessions.on('started', (source: 'auto' | 'manual', game: GameInfo | null) =>
    analytics.capture('match_started', { source, game_mode: game?.gameMode ?? null, champion: game?.champion ?? null })
  );
  sessions.on('saved', (s: MatchSummary) =>
    analytics.capture('match_ended', {
      saved: true,
      source: s.source,
      duration_sec: s.durationSec,
      game_mode: s.gameMode,
      champion: s.champion,
      result: s.result,
      apm_avg: s.apmAvg,
      apm_peak_60: s.apmPeak60,
      eapm_avg: s.eapmAvg,
      cps_avg: s.cpsAvg,
      cps_peak_1: s.cpsPeak1
    })
  );
  sessions.on('discarded', (sec: number) => analytics.capture('match_ended', { saved: false, reason: 'too-short', duration_sec: Math.round(sec) }));
  sessions.on('saved', (s) => {
    broadcast('matches:changed');
    broadcast('toast', { kind: 'ok', text: t('toast.matchSaved', { name: s.champion ?? t('toast.manualSession'), apm: s.apmAvg }) });
    if (s.result === null && s.champion) {
      log('session: sonuç boş, LCU denemesi sıraya alındı', { id: s.id });
      resolver.schedule(s.id, 3_000);
    }
  });
  resolver.on('resolved', (s: MatchSummary, r: { result: string; source: string }) => {
    broadcast('matches:changed');
    broadcast('toast', { kind: 'ok', text: t('toast.resultFilled', { name: s.champion ?? t('toast.match'), result: r.result === 'Win' ? t('common.win') : t('common.loss') }) });
  });
  sessions.on('discarded', (sec: number) => broadcast('toast', { kind: 'info', text: t('toast.discarded', { n: Math.round(sec) }) }));
  sessions.on('save-error', (message: string) => broadcast('toast', { kind: 'warn', text: t('toast.saveError', { error: message }) }));
  poller.on('listener-error', (err: unknown) => broadcast('toast', { kind: 'warn', text: t('toast.unexpected', { error: err instanceof Error ? err.message : String(err) }) }));
  hook.on('status', (s) => broadcast('hook:status', s));
  poller.on('status', () => broadcast('liveclient:status'));
  poller.on('start', () => broadcast('liveclient:status'));

  // Dinleme modu: her zaman ya da yalnızca maçta
  const applyListenMode = (): void => {
    const s = settings.get();
    if (s.listenAlways) {
      hook.start();
      return;
    }
    if (poller.isInGame() || sessions.getActive()) hook.start();
    else hook.stop();
  };
  poller.on('start', applyListenMode);
  poller.on('status', applyListenMode);
  sessions.on('changed', applyListenMode);
  poller.on('start', applyOverlay);
  poller.on('end', applyOverlay);
  poller.on('status', applyOverlay);
  focus.on('change', applyOverlay);

  // Her 5 dk: tanı için olay sayısı ve durum (sabah günlükten doğrulanabilsin)
  setInterval(() => {
    const live = sessions.tick(Date.now());
    log('durum', { hookEvents: hook.getEventCount(), hook: hook.getStatus().state, inGame: poller.isInGame(), recording: live.recording, apm60: live.apm60, totalActions: live.totalActions, front: focus.getState().bundleId || focus.getState().app, focusPaused: sessions.isFocusPaused() });
  }, 300_000);

  // 4 Hz canlı yayın (pencere görünürken)
  setInterval(() => {
    const visible = BrowserWindow.getAllWindows().some((w) => w.isVisible());
    const state = getState();
    if (visible) broadcast('state:update', state);
    if (tray) tray.setToolTip(trayTooltip(state));
  }, 250);

  // Overlay aç/kapa kısayolu (LoL öndeyken de çalışır): ayarı çevirir, Ayarlar ve tepsi menüsü de güncellenir
  const hotkeyLabel = overlayHotkeyLabel(process.platform === 'darwin');
  const toggleOverlay = (): void => {
    const s = settings.update({ overlay: !settings.get().overlay });
    log('overlay: kısayol', { overlay: s.overlay });
    applyOverlay();
    refreshTray();
    broadcast('settings:changed', s);
    broadcast('toast', { kind: 'info', text: t(s.overlay ? 'toast.overlayOn' : 'toast.overlayOff', { key: hotkeyLabel }) });
  };
  const overlayHotkey = registerOverlayHotkey(globalShortcut, toggleOverlay);
  log('overlay kısayolu', { accelerator: OVERLAY_HOTKEY, registered: overlayHotkey.registered });
  trayOverlayItem = () => ({
    label: t('tray.overlay'),
    type: 'checkbox',
    checked: settings.get().overlay,
    // Yalnızca menüde gösterilir; asıl kayıt globalShortcut ile
    accelerator: OVERLAY_HOTKEY,
    registerAccelerator: false,
    click: toggleOverlay
  });

  poller.start();
  focus.start();
  // Geliştirme modunda otomatik denetleme yok (Ayarlar'dan elle denenebilir)
  if (app.isPackaged) updates.start();
  resolver.backfill();
  applyListenMode();
  // İmzasız uygulamada SMAppService "Operation not permitted" der; yalnızca ayar açıksa dene
  if (settings.get().launchAtLogin) applyLoginItem(true);
  log('dinleme modu', { listenAlways: settings.get().listenAlways, hook: hook.getStatus().state });
  createTray();
  // `--hidden`: pencere ve Dock simgesi olmadan, yalnız tepside başla (tepsiden "Aç" ile pencere gelir)
  const startHidden = shouldStartHidden(process.argv) && tray !== null;
  log('başlangıç', { hidden: startHidden });
  if (startHidden) {
    if (process.platform === 'darwin') app.dock?.hide();
  } else {
    win = createWindow();
  }

  app.on('activate', () => showWindow());
  const shutdown = (): void => {
    quitting = true;
    try {
      sessions.finishActive('quit');
    } catch (e) {
      log('kapanışta oturum kaydedilemedi', String(e));
    }
    poller.stop();
    focus.stop();
    resolver.stop();
    updates.stop();
    overlayHotkey.dispose();
    overlayGate.cancel();
    overlay.destroy();
    hook.shutdown();
  };
  // Kapanış: oturumu kaydet, sonra bekleyen analitik isteklerine (en çok 2 sn) fırsat verip asıl çıkışı yap
  let analyticsFlushed = false;
  app.on('before-quit', (e) => {
    if (analyticsFlushed) return;
    shutdown();
    e.preventDefault();
    void analytics.flush().finally(() => {
      analyticsFlushed = true;
      app.quit();
    });
  });
  // Windows: oturum kapatma / kapatma sinyali
  (app as unknown as { on: (ev: string, cb: () => void) => void }).on('session-end', () => {
    shutdown();
    app.quit();
  });
}

/** Oturum açılışında başlat: yalnızca paketlenmiş uygulamada anlamlı (dev'de Electron ikilisini kaydetmeyelim) */
function applyLoginItem(enabled: boolean): void {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
  } catch (e) {
    log('login item ayarlanamadı', String(e));
  }
}

/** Renderer'dan gelen ayar yamasını bilinen anahtar ve tiplere indirger */
function sanitizeSettingsPatch(patch: unknown): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (!patch || typeof patch !== 'object') return out;
  const p = patch as Record<string, unknown>;
  for (const key of ['autoRecord', 'listenAlways', 'countModifiers', 'keepRunningInTray', 'launchAtLogin', 'focusFilter', 'overlay', 'analytics'] as const) {
    if (typeof p[key] === 'boolean') out[key] = p[key] as boolean;
  }
  if (isLang(p.language)) out.language = p.language;
  if (typeof p.minSessionSec === 'number' && Number.isFinite(p.minSessionSec)) out.minSessionSec = Math.max(0, Math.min(3600, Math.round(p.minSessionSec)));
  return out;
}

function trayTooltip(state: AppState): string {
  const l = state.live;
  const rec = l.recording ? t('tray.recording', { n: Math.floor(l.elapsedSec / 60) }) : '';
  return `Juke APM — ${l.apm60} APM · ${l.cps1} CPS${rec}`;
}

function refreshTray(): void {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t('tray.open'), click: () => showWindow() },
      ...(trayOverlayItem ? [trayOverlayItem()] : []),
      { type: 'separator' },
      {
        label: t('tray.quit'),
        click: () => {
          quitting = true;
          app.quit();
        }
      }
    ])
  );
}

function createTray(): void {
  try {
    const icon = nativeImage.createFromBuffer(Buffer.from(TRAY_ICON_16, 'base64'), { scaleFactor: 1 });
    icon.addRepresentation({ scaleFactor: 2, buffer: Buffer.from(TRAY_ICON_32, 'base64') });
    icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip('Juke APM');
    refreshTray();
    tray.on('click', () => showWindow());
  } catch (e) {
    log('tray oluşturulamadı', String(e));
  }
}
