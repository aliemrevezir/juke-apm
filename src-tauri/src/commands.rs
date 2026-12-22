//! Commands behind the Tauri bridge (`src/renderer/bridge/tauri.ts`). Names mirror the Electron IPC channels
//! (`matches:list` → `matches_list`), and payloads keep the shapes of `src/shared/bridge.ts`.
//! Commands that touch files or wait are async, so they never block the main thread.

use std::sync::Arc;

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::core::{Core, Out};
use crate::jsfmt::now_ms;
use crate::log::log;
use crate::store::KeyTotals;
use crate::lcu::resolver::ResultResolver;
use crate::{hook, window, AppPaths};

/// First look for a missing result: the client needs a moment to show the end screen
const RESULT_DELAY_MS: f64 = 3_000.0;

/// Sends core outputs to the UI, and re-applies the listen mode when a match or a session started or ended.
pub fn emit_outs(app: &AppHandle, core: &Core, outs: Vec<Out>) {
    for out in outs {
        let _ = match out {
            Out::SessionChanged => {
                apply_listen_mode(core);
                app.emit("session:changed", ())
            }
            Out::LiveClientStatus => {
                apply_listen_mode(core);
                app.emit("liveclient:status", ())
            }
            Out::ResultMissing { id } => {
                app.state::<ResultResolver>().schedule(&id, now_ms() + RESULT_DELAY_MS);
                Ok(())
            }
            Out::MatchesChanged => app.emit("matches:changed", ()),
            Out::Toast { kind, key, params } => app.emit("toast", json!({ "kind": kind, "key": key, "params": params })),
        };
    }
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

/// Returns the settings after the update. `overlay` and `launchAtLogin` are stored but have no effect yet
/// (phase 5), nor does `analytics` (phase 6).
#[tauri::command]
pub async fn settings_update(app: AppHandle, core: State<'_, Arc<Core>>, patch: Value) -> Result<Map<String, Value>, String> {
    let settings = core.update_settings(&patch).map_err(|e| {
        log(format!("settings: not written: {e}"));
        e.to_string()
    })?;
    apply_listen_mode(&core);
    let _ = app.emit("settings:changed", &settings);
    Ok(settings)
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
pub async fn hook_restart() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(hook::restart).await.map_err(|e| e.to_string())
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
    /// Runtime version line. Still named `electron` until phase 6 renames it to `runtime` in the UI type.
    electron: String,
    /// Node's `process.platform` names, which the UI already knows.
    platform: &'static str,
}

#[tauri::command]
pub async fn app_info(app: AppHandle, paths: State<'_, AppPaths>) -> Result<AppInfo, String> {
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        log_path: paths.log.display().to_string(),
        user_data: paths.data.display().to_string(),
        electron: format!("Tauri {}", tauri::VERSION),
        platform: node_platform(),
    })
}

fn node_platform() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

/// Pushes `state:update` four times a second while the main window is visible. The engine ticks every
/// time even when nothing is shown, because ticks update the session peaks. Also ends recordings whose match
/// did not come back.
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
                n += 1;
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
