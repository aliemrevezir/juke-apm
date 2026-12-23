//! Commands behind the Tauri bridge (`src/renderer/bridge/tauri.ts`). Names mirror the Electron IPC channels
//! (`matches:list` → `matches_list`), and payloads keep the shapes of `src/shared/bridge.ts`.
//! Commands that touch files or wait are async, so they never block the main thread.

use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::analytics::Analytics;
use crate::core::{Core, Out, AUTOSAVE_MS};
use crate::jsfmt::now_ms;
use crate::log::log;
use crate::store::KeyTotals;
use crate::lcu::resolver::ResultResolver;
use crate::hotkey::Hotkey;
use crate::update::{is_trusted_release_url, UpdateChecker, UpdateStatus};
use crate::{export, hook, i18n, overlay, startup, tray, window, AppPaths};

/// First look for a missing result: the client needs a moment to show the end screen
const RESULT_DELAY_MS: f64 = 3_000.0;

/// Sends core outputs to the UI, and re-applies the listen mode and the overlay when a match, a session or the
/// focus changed.
pub fn emit_outs(app: &AppHandle, core: &Core, outs: Vec<Out>) {
    for out in outs {
        let _ = match out {
            Out::SessionChanged => {
                apply_listen_mode(core);
                overlay::nudge(app);
                app.emit("session:changed", ())
            }
            Out::LiveClientStatus => {
                apply_listen_mode(core);
                overlay::nudge(app);
                app.emit("liveclient:status", ())
            }
            Out::ResultMissing { id } => {
                app.state::<ResultResolver>().schedule(&id, now_ms() + RESULT_DELAY_MS);
                Ok(())
            }
            Out::MatchesChanged => app.emit("matches:changed", ()),
            Out::Toast { kind, key, params } => app.emit("toast", json!({ "kind": kind, "key": key, "params": params })),
            Out::Track { event, props } => {
                app.state::<Analytics>().capture(event, props);
                Ok(())
            }
        };
    }
}

/// Only the usage statistics of `outs`: while quitting there is no UI left to tell.
pub fn capture_events(app: &AppHandle, outs: &[Out]) {
    let Some(analytics) = app.try_state::<Analytics>() else { return };
    for out in outs {
        if let Out::Track { event, props } = out {
            analytics.capture(event, props.clone());
        }
    }
}

/// Usage statistics: only from the released app, and only while the setting is on.
pub fn start_analytics(core: &Arc<Core>, data: &Path, version: &str, release: bool) -> Analytics {
    if !release {
        return Analytics::off();
    }
    let core = core.clone();
    Analytics::start(data, version, node_platform(), node_arch(), Box::new(move || core.settings()["analytics"] == true))
}

/// Tells the UI about every status, and the statistics once about each new version.
pub fn update_checker(app: &AppHandle, version: &str) -> Arc<UpdateChecker> {
    let (app, announced) = (app.clone(), Mutex::new(HashSet::new()));
    let on_status = move |status: &UpdateStatus| {
        let _ = app.emit("update:status", status);
        if let UpdateStatus::Available { latest, .. } = status {
            if announced.lock().unwrap().insert(latest.version.clone()) {
                app.state::<Analytics>().capture("update_available", json!({ "latest_version": latest.version }));
            }
        }
    };
    Arc::new(UpdateChecker::new(version, node_platform(), node_arch(), Box::new(on_status)))
}

/// Listen always, or only during a match or a session (`applyListenMode`).
pub fn apply_listen_mode(core: &Core) {
    if core.wants_input() {
        hook::start();
    } else {
        hook::stop();
    }
}

/// `AppState`, also pushed as `state:update` four times a second while the window is visible.
pub fn app_state(core: &Core) -> Value {
    core.state(now_ms(), hook::status())
}

#[tauri::command]
pub async fn state_get(core: State<'_, Arc<Core>>) -> Result<Value, String> {
    Ok(app_state(&core))
}

#[tauri::command]
pub async fn settings_get(core: State<'_, Arc<Core>>) -> Result<Map<String, Value>, String> {
    Ok(core.settings())
}

#[tauri::command]
pub async fn matches_list(core: State<'_, Arc<Core>>) -> Result<Vec<Value>, String> {
    Ok(core.store.lock().unwrap().list())
}

#[tauri::command]
pub async fn matches_get(core: State<'_, Arc<Core>>, id: String) -> Result<Option<Value>, String> {
    Ok(core.store.lock().unwrap().get(&id))
}

#[tauri::command]
pub async fn matches_key_totals(core: State<'_, Arc<Core>>) -> Result<KeyTotals, String> {
    Ok(core.store.lock().unwrap().key_totals())
}

#[tauri::command]
pub async fn matches_delete(app: AppHandle, core: State<'_, Arc<Core>>, id: String) -> Result<bool, String> {
    let ok = core.store.lock().unwrap().remove(&id);
    if ok {
        emit_outs(&app, &core, vec![Out::MatchesChanged]);
    }
    Ok(ok)
}

/// Returns the settings after the update.
#[tauri::command]
pub async fn settings_update(app: AppHandle, core: State<'_, Arc<Core>>, patch: Value) -> Result<Map<String, Value>, String> {
    change_settings(&app, &core, &patch)
}

/// Stores the change and applies it everywhere. Writes a file: call it off the main thread.
fn change_settings(app: &AppHandle, core: &Core, patch: &Value) -> Result<Map<String, Value>, String> {
    let before = core.settings();
    let settings = core.update_settings(patch).map_err(|e| {
        log(format!("settings: not written: {e}"));
        e.to_string()
    })?;
    apply_listen_mode(core);
    overlay::nudge(app);
    tray::refresh(app, &settings);
    if settings["launchAtLogin"] != before["launchAtLogin"] {
        startup::apply_login_item(settings["launchAtLogin"] == true);
    }
    let _ = app.emit("settings:changed", &settings);
    Ok(settings)
}

/// The shortcut or the tray menu: flips the overlay setting. Returns at once, both call it on the main thread.
pub fn toggle_overlay(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Arc<Core>>();
        let on = core.settings()["overlay"] != true;
        log(format!("overlay: toggled on={on}"));
        let toast = match change_settings(&app, &core, &json!({ "overlay": on })) {
            Ok(_) => Out::Toast {
                kind: "info",
                key: if on { "toast.overlayOn" } else { "toast.overlayOff" },
                params: json!({ "key": i18n::hotkey_label() }),
            },
            Err(error) => {
                // The menu item has flipped its own check mark already
                tray::refresh(&app, &core.settings());
                Out::Toast { kind: "warn", key: "toast.unexpected", params: json!({ "error": error }) }
            }
        };
        emit_outs(&app, &core, vec![toast]);
    });
}

/// Like Electron's `shell.openPath`: resolves to an error message, or "" on success.
#[tauri::command]
pub async fn matches_open_folder(app: AppHandle, core: State<'_, Arc<Core>>) -> Result<String, String> {
    let dir = core.store.lock().unwrap().dir().to_path_buf();
    if !dir.is_dir() {
        return Ok(format!("Folder not found: {}", dir.display()));
    }
    match app.opener().open_path(dir.to_string_lossy(), None::<&str>) {
        Ok(()) => Ok(String::new()),
        Err(e) => {
            log(format!("open matches folder failed: {e}"));
            Ok(e.to_string())
        }
    }
}

#[tauri::command]
pub async fn session_start_manual(app: AppHandle, core: State<'_, Arc<Core>>) -> Result<bool, String> {
    let (ok, outs) = core.start_manual(now_ms());
    emit_outs(&app, &core, outs);
    Ok(ok)
}

#[tauri::command]
pub async fn session_stop_manual(app: AppHandle, core: State<'_, Arc<Core>>) -> Result<bool, String> {
    let (ok, outs) = core.stop_manual(now_ms());
    emit_outs(&app, &core, outs);
    Ok(ok)
}

#[tauri::command]
pub async fn hook_restart(core: State<'_, Arc<Core>>) -> Result<Value, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        hook::restart();
        // The restart listens; outside a match that may not be wanted
        apply_listen_mode(&core);
        hook::status()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Opens the macOS privacy pane. Nothing to open on Windows.
#[tauri::command]
pub async fn hook_open_permission_settings(app: AppHandle, pane: String) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let url = if pane == "accessibility" {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
        } else {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
        };
        app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Like Electron's `shell.showItemInFolder(logPath)`.
#[tauri::command]
pub async fn app_open_log(app: AppHandle, paths: State<'_, AppPaths>) -> Result<(), String> {
    let target = if paths.log.exists() { paths.log.clone() } else { paths.data.clone() };
    app.opener().reveal_item_in_dir(&target).map_err(|e| {
        log(format!("reveal log failed: {e}"));
        e.to_string()
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    log_path: String,
    user_data: String,
    /// "Tauri 2.x · WebView 6xx"
    runtime: String,
    /// Node's `process.platform` names, which the UI already knows.
    platform: &'static str,
    overlay_hotkey: HotkeyInfo,
}

#[derive(Serialize)]
pub struct HotkeyInfo {
    label: &'static str,
    /// False: another application holds the shortcut
    registered: bool,
}

#[tauri::command]
pub async fn app_info(app: AppHandle, paths: State<'_, AppPaths>) -> Result<AppInfo, String> {
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        log_path: paths.log.display().to_string(),
        user_data: paths.data.display().to_string(),
        runtime: match tauri::webview_version() {
            Ok(webview) => format!("Tauri {} · WebView {webview}", tauri::VERSION),
            Err(_) => format!("Tauri {}", tauri::VERSION),
        },
        platform: node_platform(),
        overlay_hotkey: HotkeyInfo {
            label: i18n::hotkey_label(),
            registered: app.try_state::<Hotkey>().is_some_and(|h| h.registered),
        },
    })
}

fn node_platform() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

/// `process.arch` in Node, as the names of the release files have it.
fn node_arch() -> &'static str {
    match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    }
}

// ── exports ──

/// Saves a CSV that the UI built, where the user says in the save dialog. False: cancelled or failed.
#[tauri::command]
pub async fn save_csv(app: AppHandle, core: State<'_, Arc<Core>>, file_name: String, content: String) -> Result<bool, String> {
    let handle = app.clone();
    let saved = spawn_blocking(move || export::save_as(&handle, &file_name, ("CSV", "csv"), None, content.as_bytes())).await?;
    Ok(saved.unwrap_or_else(|error| {
        log(format!("csv export failed: {error}"));
        emit_outs(&app, &core, vec![Out::Toast { kind: "warn", key: "toast.csvFailed", params: json!({ "error": error }) }]);
        false
    }))
}

/// Saves the share card of a stored match, a PNG data URL drawn by the UI. False: cancelled, refused or failed.
#[tauri::command]
pub async fn matches_save_share_card(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    id: String,
    file_name: String,
    png_data_url: String,
) -> Result<bool, String> {
    let Some(rec) = core.store.lock().unwrap().get(&id) else { return Ok(false) };
    let Some(png) = export::decode_png(&png_data_url) else { return Ok(false) };
    let handle = app.clone();
    let saved = spawn_blocking(move || export::save_as(&handle, &file_name, ("PNG", "png"), dirs::picture_dir(), &png)).await?;
    let (ok, outs) = match saved {
        Ok(false) => (false, vec![]),
        Ok(true) => (
            true,
            vec![
                Out::Track { event: "share_card_saved", props: export::share_card_event_props(&rec) },
                Out::Toast { kind: "ok", key: "toast.cardSaved", params: json!({}) },
            ],
        ),
        Err(error) => {
            log(format!("share card not saved: {error}"));
            (false, vec![Out::Toast { kind: "warn", key: "toast.cardFailed", params: json!({ "error": error }) }])
        }
    };
    emit_outs(&app, &core, outs);
    Ok(ok)
}

async fn spawn_blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

// ── updates ──

#[tauri::command]
pub async fn update_get(updates: State<'_, Arc<UpdateChecker>>) -> Result<UpdateStatus, String> {
    Ok(updates.status())
}

#[tauri::command]
pub async fn update_check(updates: State<'_, Arc<UpdateChecker>>) -> Result<UpdateStatus, String> {
    let updates = updates.inner().clone();
    spawn_blocking(move || updates.check()).await
}

/// Opens the download of the new version in the browser. False: there is none.
#[tauri::command]
pub async fn update_download(app: AppHandle, updates: State<'_, Arc<UpdateChecker>>) -> Result<bool, String> {
    let Some(latest) = updates.available() else { return Ok(false) };
    if !open_release_url(&app, &latest.download_url)? {
        return Ok(false);
    }
    app.state::<Analytics>().capture("update_download_clicked", json!({ "latest_version": latest.version }));
    Ok(true)
}

#[tauri::command]
pub async fn update_open_notes(app: AppHandle, updates: State<'_, Arc<UpdateChecker>>) -> Result<(), String> {
    if let Some(latest) = updates.available() {
        open_release_url(&app, &latest.page_url)?;
    }
    Ok(())
}

/// Checked again right before opening, whatever the parser let through.
fn open_release_url(app: &AppHandle, url: &str) -> Result<bool, String> {
    if !is_trusted_release_url(url) {
        return Ok(false);
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        log(format!("release page not opened: {e}"));
        e.to_string()
    })?;
    Ok(true)
}

/// Four times a second: pushes `state:update` to the windows that are visible and keeps the tray tooltip live.
/// The engine ticks every time even when nothing is shown, because ticks update the session peaks. Also ends
/// recordings whose match did not come back, and autosaves the open session.
pub fn spawn_state_loop(app: AppHandle) {
    std::thread::Builder::new()
        .name("state-tick".into())
        .spawn(move || {
            let mut n: u64 = 0;
            loop {
                std::thread::sleep(std::time::Duration::from_millis(250));
                let core = app.state::<Arc<Core>>();
                emit_outs(&app, &core, core.end_overdue(now_ms()));
                let state = app_state(&core);
                let visible = app.get_webview_window(window::MAIN).is_some_and(|w| w.is_visible().unwrap_or(false));
                if visible {
                    let _ = app.emit_to(window::MAIN, "state:update", &state);
                }
                if overlay::is_visible() {
                    let _ = app.emit_to(overlay::LABEL, "state:update", &state);
                }
                tray::update_tooltip(&app, &state);
                n += 1;
                if n.is_multiple_of(AUTOSAVE_MS / 250) {
                    core.autosave(now_ms());
                }
                // Diagnostic line every 5 minutes, without any key content
                if n.is_multiple_of(1200) {
                    log(format!(
                        "status hookEvents={} hook={} inGame={} recording={} apm60={} totalActions={} focusPaused={}",
                        hook::event_count(),
                        state["hook"]["state"],
                        state["liveClient"]["inGame"],
                        state["live"]["recording"],
                        state["live"]["apm60"],
                        state["live"]["totalActions"],
                        state["focusPaused"]
                    ));
                }
            }
        })
        .expect("state thread");
}
