//! Which application is in front, once a second. Twin of `src/main/input/focus.ts`, but through the system
//! APIs (native/shim_mac.m, native/shim.c) instead of parsing `lsappinfo` or PowerShell output.
//!
//! Fail open: when the front application cannot be read, `known` is false and nothing is filtered. A wrong
//! "the game is not in front" would silently drop the input of a whole match.

use serde_json::{json, Value};

use crate::log::log;

pub const POLL_MS: u64 = 1000;
/// This many failed reads in a row turn the filter off until a read works again.
const FAILURES_TO_UNKNOWN: u32 = 3;

const LOL_BUNDLE_PREFIX: &str = "com.riotgames.LeagueofLegends";
/// Game and client process names on Windows (no extension, lower case)
const WIN_LOL_PROCESSES: [&str; 4] = ["league of legends", "leagueclient", "leagueclientux", "leagueclientuxrender"];

#[derive(Debug, Clone, PartialEq)]
pub struct FocusState {
    /// Can the front application be read?
    pub known: bool,
    /// Is it the game or its client?
    pub is_lol: bool,
    pub app: String,
    /// Bundle id on macOS, process name on Windows
    pub id: String,
}

impl FocusState {
    pub const fn unknown() -> Self {
        Self { known: false, is_lol: true, app: String::new(), id: String::new() }
    }

    /// `AppState.focus`
    pub fn to_json(&self) -> Value {
        json!({ "known": self.known, "isLoL": self.is_lol, "app": self.app })
    }
}

/// One look at the front application.
#[derive(Debug, Clone, PartialEq)]
pub enum Reading {
    App { id: String, name: String },
    /// Nothing is in front right now (Windows, while switching windows): keep the last state
    Nothing,
    Failed(&'static str),
}

pub fn is_lol_bundle(id: &str) -> bool {
    id.starts_with(LOL_BUNDLE_PREFIX)
}

pub fn is_lol_process(name: &str) -> bool {
    WIN_LOL_PROCESSES.contains(&name.to_lowercase().as_str())
}

/// Turns readings into states.
#[derive(Debug)]
pub struct FocusWatcher {
    state: FocusState,
    failures: u32,
    is_lol: fn(&str) -> bool,
}

impl FocusWatcher {
    pub fn new() -> Self {
        Self::with_rule(if cfg!(windows) { is_lol_process } else { is_lol_bundle })
    }

    fn with_rule(is_lol: fn(&str) -> bool) -> Self {
        Self { state: FocusState::unknown(), failures: 0, is_lol }
    }

    /// The new state, only when the front application changed.
    pub fn observe(&mut self, reading: Reading) -> Option<FocusState> {
        let next = match reading {
            Reading::Nothing => return None,
            // Without an id we cannot tell whether the game is in front
            Reading::App { id, .. } if id.is_empty() => return self.fail("the front application has no id"),
            Reading::Failed(why) => return self.fail(why),
            Reading::App { id, name } => FocusState { known: true, is_lol: (self.is_lol)(&id), app: name, id },
        };
        self.failures = 0;
        self.set(next)
    }

    fn fail(&mut self, why: &str) -> Option<FocusState> {
        self.failures = self.failures.saturating_add(1);
        if self.failures != FAILURES_TO_UNKNOWN {
            return None;
        }
        log(format!("focus: cannot read the front application, filter off: {why}"));
        self.set(FocusState::unknown())
    }

    fn set(&mut self, next: FocusState) -> Option<FocusState> {
        let changed = next.is_lol != self.state.is_lol || next.known != self.state.known || next.id != self.state.id;
        self.state = next;
        changed.then(|| self.state.clone())
    }
}

/// Asks the system. On macOS the main thread does the reading, for at most 0.5 s (see native/shim_mac.m), so
/// call this from another thread, once a second.
pub fn read_front_app() -> Reading {
    extern "C" {
        /// 1: `id` and `name` are filled in (UTF-8, NUL-terminated). 0: nothing is in front. -1: failed.
        fn juke_front_app(id: *mut u8, id_len: usize, name: *mut u8, name_len: usize) -> i32;
    }
    let mut id = [0u8; 512];
    let mut name = [0u8; 512];
    match unsafe { juke_front_app(id.as_mut_ptr(), id.len(), name.as_mut_ptr(), name.len()) } {
        1 => Reading::App { id: c_text(&id), name: c_text(&name) },
        0 => Reading::Nothing,
        _ => Reading::Failed("the system call failed"),
    }
}

pub fn c_text(buf: &[u8]) -> String {
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str) -> Reading {
        Reading::App { id: id.into(), name: "App".into() }
    }

    const GAME: &str = "com.riotgames.LeagueofLegends.GameClient";

    #[test]
    fn lol_client_and_game_client_count_as_lol() {
        assert!(is_lol_bundle("com.riotgames.LeagueofLegends.LeagueClientUx"));
        assert!(is_lol_bundle(GAME));
    }

    #[test]
    fn other_apps_are_not_lol_and_empty_output_does_not_crash() {
        assert!(!is_lol_bundle("com.hnc.Discord"));
        assert!(!is_lol_bundle("com.riotgames.RiotGames.RiotClientUx"));
        assert!(!is_lol_bundle(""));
    }

    #[test]
    fn turns_the_filter_off_when_the_output_has_no_bundle_id_and_recovers() {
        let mut w = FocusWatcher::with_rule(is_lol_bundle);
        assert!(!w.observe(app("com.hnc.Discord")).unwrap().is_lol);
        assert_eq!(w.observe(app("")), None);
        assert_eq!(w.observe(Reading::Failed("x")), None);
        assert_eq!(w.observe(app("")), Some(FocusState::unknown()));
        assert_eq!(w.observe(app("")), None, "announced once");
        assert!(w.observe(app(GAME)).is_some_and(|s| s.known && s.is_lol));
    }

    #[test]
    fn emits_change_only_when_something_changed() {
        let mut w = FocusWatcher::with_rule(is_lol_bundle);
        assert!(w.observe(app("a")).is_some());
        assert!(w.observe(app("a")).is_none());
        assert!(w.observe(app(GAME)).is_some());
        assert!(w.observe(Reading::Nothing).is_none());
    }

    #[test]
    fn recognizes_game_and_client_processes_in_any_case() {
        for name in ["League of Legends", "LeagueClientUx", "LeagueClientUxRender", "leagueclient"] {
            assert!(is_lol_process(name), "{name}");
        }
    }

    #[test]
    fn other_processes_are_not_the_game_exact_match_needed() {
        for name in ["Discord", "chrome", "League of Legends Wiki Viewer", ""] {
            assert!(!is_lol_process(name), "{name}");
        }
    }

    #[test]
    fn the_system_call_answers() {
        // Here nothing runs the main loop, so macOS answers with a failure. It only must not hang or crash.
        if let Reading::App { id, name } = read_front_app() {
            assert!(!id.contains('\0') && !name.contains('\0'));
        }
    }
}
