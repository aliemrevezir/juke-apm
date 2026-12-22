//! How the app starts: hidden or with a window, and at login or not. Twin of `src/main/startup.ts` and
//! `applyLoginItem` in `src/main/index.ts`.

use crate::log::log;

/// Start in the tray only, without a window (for example together with the game's launcher).
pub const HIDDEN_FLAG: &str = "--hidden";

pub fn should_start_hidden<S: AsRef<str>>(args: impl IntoIterator<Item = S>) -> bool {
    args.into_iter().any(|a| a.as_ref() == HIDDEN_FLAG)
}

/// Adds or removes the login item. Only for the packaged app, so that a development binary never registers
/// itself. Talks to a system service: call it off the main thread.
pub fn apply_login_item(enabled: bool) {
    if !is_packaged() {
        return;
    }
    extern "C" {
        /// 0: done. 1: not supported on this system. -1: failed, `error` is filled in (NUL-terminated).
        fn juke_login_item(enabled: i32, error: *mut u8, error_len: usize) -> i32;
    }
    let mut error = [0u8; 512];
    match unsafe { juke_login_item(i32::from(enabled), error.as_mut_ptr(), error.len()) } {
        0 => log(format!("login item: enabled={enabled}")),
        1 => log("login item: needs macOS 13 or later"),
        _ => log(format!("login item: could not set enabled={enabled}: {}", crate::focus::c_text(&error))),
    }
}

fn is_packaged() -> bool {
    if cfg!(debug_assertions) {
        return false;
    }
    // `tauri build --no-bundle` leaves a bare binary, which macOS cannot register
    !cfg!(target_os = "macos") || std::env::current_exe().is_ok_and(|p| p.to_string_lossy().contains(".app/Contents/MacOS/"))
}

#[cfg(test)]
mod tests {
    use super::should_start_hidden;

    // ── same cases as src/main/startup.test.ts ──

    #[test]
    fn starts_with_a_window_without_the_flag() {
        assert!(!should_start_hidden(["/Applications/Juke APM.app/Contents/MacOS/Juke APM"]));
    }

    #[test]
    fn starts_hidden_with_the_flag() {
        assert!(should_start_hidden(["Juke APM", "--hidden"]));
    }

    #[test]
    fn similar_flags_do_not_count() {
        assert!(!should_start_hidden(["Juke APM", "--hidden-foo", "--not-hidden"]));
    }
}
