//! Appends to `<data>/juke-apm.log`. The `[tauri]` tag tells the lines from those of the Electron versions (up
//! to 0.2.0) in the same file. Never creates the data folder: if it does not exist yet, lines only go to
//! stderr. Never logs key content.

use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

pub fn init(path: PathBuf) {
    let _ = LOG_PATH.set(path);
}

pub fn log(msg: impl AsRef<str>) {
    let line = format!("{} [tauri] {}", crate::jsfmt::iso_from_ms(crate::jsfmt::now_ms()), msg.as_ref());
    eprintln!("{line}");
    let Some(path) = LOG_PATH.get() else { return };
    if !path.parent().is_some_and(|p| p.is_dir()) {
        return;
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{line}");
    }
}
