//! macOS: getting the Accessibility permission. Opens the right list in System Settings and puts a small panel
//! next to it, from which the user drags the app's icon into the list (native/permission_mac.m). The state loop
//! notices the granted permission by itself (`poll`), so nothing has to be restarted.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::core::Core;
use crate::log::log;
use crate::{commands, hook, window};

const SETTINGS_URL: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

/// The user came from the app's own button, so the app comes back to the front once the permission is there.
static GUIDING: AtomicBool = AtomicBool::new(false);

/// Opens the Accessibility list, with the drag panel while the permission is missing. Nothing to do on Windows.
pub fn guide(app: &AppHandle, core: &Core) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Ok(());
    }
    app.opener().open_url(SETTINGS_URL, None::<&str>).map_err(|e| {
        log(format!("permission: System Settings not opened: {e}"));
        e.to_string()
    })?;
    if !hook::trusted() {
        GUIDING.store(true, Ordering::SeqCst);
        let shown = panel::show(core.settings()["language"].as_str().unwrap_or("en"));
        log(format!("permission: guide opened, panel={shown}"));
    }
    Ok(())
}

/// Called about once a second: starts listening as soon as a missing permission has been granted.
pub fn poll(app: &AppHandle, core: &Core) {
    if !hook::granted_since() {
        return;
    }
    log("permission: Accessibility granted");
    commands::apply_listen_mode(core);
    panel::hide();
    if GUIDING.swap(false, Ordering::SeqCst) {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || window::show_main(&handle));
    }
}

#[cfg(target_os = "macos")]
mod panel {
    use std::ffi::{c_char, CString};

    use crate::i18n::t;

    extern "C" {
        fn juke_permission_panel_show(title: *const c_char, hint: *const c_char, close: *const c_char) -> i32;
        fn juke_permission_panel_hide();
    }

    /// False: a development binary, which the list would not accept.
    pub fn show(lang: &str) -> bool {
        let text = |key| CString::new(t(lang, key)).unwrap_or_default();
        let (title, hint, close) = (text("permission.dragTitle"), text("permission.dragHint"), text("permission.close"));
        // The texts are copied before the call returns
        unsafe { juke_permission_panel_show(title.as_ptr(), hint.as_ptr(), close.as_ptr()) != 0 }
    }

    pub fn hide() {
        unsafe { juke_permission_panel_hide() }
    }
}

#[cfg(not(target_os = "macos"))]
mod panel {
    pub fn show(_lang: &str) -> bool {
        false
    }

    pub fn hide() {}
}
