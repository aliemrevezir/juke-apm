//! Where user data lives. The Tauri build uses the Electron build's folder, so there is no data migration
//! (docs/tauri-migration-plan.md, section 5.1).

use std::path::PathBuf;

/// Folder name Electron derives from package.json `name`.
const DATA_DIR_NAME: &str = "juke-apm";

/// Environment override, for development and tests.
pub const DATA_DIR_ENV: &str = "JUKE_APM_DATA_DIR";

/// macOS `~/Library/Application Support/juke-apm`, Windows `%APPDATA%\juke-apm`.
///
/// Deliberately not Tauri's `app_data_dir()`, which is named after the bundle identifier.
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os(DATA_DIR_ENV).filter(|v| !v.is_empty()) {
        return PathBuf::from(dir);
    }
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join(DATA_DIR_NAME)
}

pub fn log_path(data: &std::path::Path) -> PathBuf {
    data.join("juke-apm.log")
}
