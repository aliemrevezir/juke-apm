//! Commands behind the Tauri bridge (`src/renderer/bridge/tauri.ts`). Names mirror the Electron IPC channels
//! (`matches:list` → `matches_list`), and payloads keep the shapes of `src/shared/bridge.ts`.
//! Every command does file I/O, so all of them are async and never block the main thread.

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::State;
use tauri_plugin_opener::OpenerExt;

use crate::log::log;
use crate::store::{load_settings, KeyTotals, MatchStore};
use crate::AppPaths;

#[tauri::command]
pub async fn settings_get(paths: State<'_, AppPaths>) -> Result<Map<String, Value>, String> {
    Ok(load_settings(&paths.data))
}

#[tauri::command]
pub async fn matches_list(paths: State<'_, AppPaths>) -> Result<Vec<Value>, String> {
    Ok(MatchStore::new(&paths.data).list())
}

#[tauri::command]
pub async fn matches_get(paths: State<'_, AppPaths>, id: String) -> Result<Option<Value>, String> {
    Ok(MatchStore::new(&paths.data).get(&id))
}

#[tauri::command]
pub async fn matches_key_totals(paths: State<'_, AppPaths>) -> Result<KeyTotals, String> {
    Ok(MatchStore::new(&paths.data).key_totals())
}

/// Like Electron's `shell.openPath`: resolves to an error message, or "" on success.
#[tauri::command]
pub async fn matches_open_folder(app: tauri::AppHandle, paths: State<'_, AppPaths>) -> Result<String, String> {
    let store = MatchStore::new(&paths.data);
    let dir = store.dir();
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

/// Like Electron's `shell.showItemInFolder(logPath)`.
#[tauri::command]
pub async fn app_open_log(app: tauri::AppHandle, paths: State<'_, AppPaths>) -> Result<(), String> {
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
pub async fn app_info(app: tauri::AppHandle, paths: State<'_, AppPaths>) -> Result<AppInfo, String> {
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
