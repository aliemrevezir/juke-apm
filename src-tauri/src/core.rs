//! The headless core: metrics engine, the current session and the stores. Twin of the manual-session part
//! of `src/main/session/manager.ts` (auto sessions from the Live Client come in phase 4).
//!
//! Locking: the input hook only ever takes `live`, for a few microseconds per event, because a slow event
//! callback delays keyboard and mouse input system-wide. File I/O happens under `store` only, never while
//! `live` is held.

use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::engine::{to_match_record, MetricsEngine, Source};
use crate::jsfmt::{js_round, now_ms, num};
use crate::log::log;
use crate::store::{load_settings, MatchStore};

/// Something the UI should hear about. The app layer turns these into Tauri events.
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    SessionChanged,
    MatchesChanged,
    /// Toast text is translated in the renderer (`src/renderer/bridge/tauri.ts`), so the strings keep one
    /// source in `src/shared/i18n`. A param of the form `{ "key": "..." }` is itself translated.
    Toast { kind: &'static str, key: &'static str, params: Value },
}

pub struct Live {
    pub engine: MetricsEngine,
    active: Option<Active>,
}

#[derive(Debug, Clone, Copy)]
struct Active {
    source: Source,
}

pub struct Core {
    pub live: Mutex<Live>,
    pub store: Mutex<MatchStore>,
    settings: Mutex<Map<String, Value>>,
    app_version: String,
}

impl Core {
    pub fn open(data: &Path, app_version: &str) -> Self {
        let settings = load_settings(data);
        let count_modifiers = settings.get("countModifiers").and_then(Value::as_bool).unwrap_or(false);
        Self {
            live: Mutex::new(Live { engine: MetricsEngine::new(count_modifiers), active: None }),
            store: Mutex::new(MatchStore::open(data)),
            settings: Mutex::new(settings),
            app_version: app_version.to_owned(),
        }
    }

    pub fn settings(&self) -> Map<String, Value> {
        self.settings.lock().unwrap().clone()
    }

    fn setting_bool(&self, key: &str, default: bool) -> bool {
        self.settings.lock().unwrap().get(key).and_then(Value::as_bool).unwrap_or(default)
    }

    fn min_session_sec(&self) -> f64 {
        self.settings.lock().unwrap().get("minSessionSec").and_then(Value::as_f64).unwrap_or(60.0)
    }

    pub fn listen_always(&self) -> bool {
        self.setting_bool("listenAlways", true)
    }

    // ── input (called from the hook thread) ──

    pub fn key_down(&self, code: u32, t: f64) {
        self.live.lock().unwrap().engine.key_down(code, t);
    }

    pub fn key_up(&self, code: u32) {
        self.live.lock().unwrap().engine.key_up(code);
    }

    pub fn mouse_down(&self, button: u32, t: f64) {
        self.live.lock().unwrap().engine.mouse_down(button, t);
    }

    pub fn release_all_keys(&self) {
        self.live.lock().unwrap().engine.release_all_keys();
    }

    // ── sessions ──

    pub fn has_active(&self) -> bool {
        self.live.lock().unwrap().active.is_some()
    }

    pub fn tick(&self, now: f64) -> Value {
        self.live.lock().unwrap().engine.tick(now)
    }

    pub fn start_manual(&self, now: f64) -> (bool, Vec<Out>) {
        let count_modifiers = self.setting_bool("countModifiers", false);
        let mut live = self.live.lock().unwrap();
        if live.active.is_some() {
            return (false, vec![]);
        }
        live.engine.set_count_modifiers(count_modifiers);
        live.engine.start_session(now, Source::Manual);
        live.active = Some(Active { source: Source::Manual });
        drop(live);
        log("session: started manual");
        (true, vec![Out::SessionChanged])
    }

    pub fn stop_manual(&self, now: f64) -> (bool, Vec<Out>) {
        let is_manual = matches!(self.live.lock().unwrap().active, Some(Active { source: Source::Manual }));
        if !is_manual {
            return (false, vec![]);
        }
        (true, self.finish("manual-stop", now))
    }

    /// On quit: save the open session, if any.
    pub fn finish_active(&self, reason: &str) -> Vec<Out> {
        if !self.has_active() {
            return vec![];
        }
        self.finish(reason, now_ms())
    }

    fn finish(&self, reason: &str, now: f64) -> Vec<Out> {
        let (source, result) = {
            let mut live = self.live.lock().unwrap();
            let Some(active) = live.active.take() else { return vec![] };
            (active.source, live.engine.stop_session(now))
        };
        let min = self.min_session_sec();
        if result.duration_sec < min {
            log(format!("session: too short, discarded source={} reason={reason} durationSec={} min={min}", source.as_str(), result.duration_sec));
            return vec![
                Out::SessionChanged,
                Out::Toast { kind: "info", key: "toast.discarded", params: json!({ "n": num(js_round(result.duration_sec)) }) },
            ];
        }
        // Manual sessions without a match carry no game info (the Live Client comes in phase 4).
        let rec = to_match_record(&result, source, None, &self.app_version, None);
        let id = rec["id"].as_str().unwrap_or_default().to_owned();
        let saved = self.store.lock().unwrap().save(&rec);
        match saved {
            Ok(summary) => {
                log(format!("session: finished source={} reason={reason} id={id} apmAvg={}", source.as_str(), rec["apm"]["avg"]));
                let name = summary.get("champion").filter(|c| !c.is_null()).cloned().unwrap_or_else(|| json!({ "key": "toast.manualSession" }));
                vec![
                    Out::SessionChanged,
                    Out::Toast { kind: "ok", key: "toast.matchSaved", params: json!({ "name": name, "apm": summary["apmAvg"] }) },
                    Out::MatchesChanged,
                ]
            }
            Err(e) => {
                log(format!("session: RECORD NOT WRITTEN id={id} error={e}"));
                vec![
                    Out::SessionChanged,
                    Out::Toast { kind: "warn", key: "toast.saveError", params: json!({ "error": e.to_string() }) },
                ]
            }
        }
    }

    /// `AppState` for the UI. Live Client and focus are idle until phase 4.
    pub fn state(&self, now: f64, hook: Value) -> Value {
        json!({
            "live": self.tick(now),
            "hook": hook,
            "liveClient": { "inGame": false, "lastError": null, "game": null },
            "focus": { "known": false, "isLoL": false, "app": "" },
            "focusPaused": false,
            "settings": self.settings()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn core_with(settings: Value) -> (tempfile::TempDir, Core) {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("settings.json"), settings.to_string()).unwrap();
        let core = Core::open(tmp.path(), "9.9.9");
        (tmp, core)
    }

    #[test]
    fn manual_session_is_recorded_and_saved() {
        let (tmp, core) = core_with(json!({ "minSessionSec": 1 }));
        let t0 = 1_797_640_000_000.0;
        assert!(core.start_manual(t0).0);
        assert!(!core.start_manual(t0 + 1.0).0, "only one session at a time");
        core.key_down(16, t0 + 100.0);
        core.key_up(16);
        core.mouse_down(1, t0 + 200.0);
        let (ok, outs) = core.stop_manual(t0 + 5_000.0);
        assert!(ok);
        assert_eq!(outs[0], Out::SessionChanged);
        assert!(matches!(&outs[1], Out::Toast { key: "toast.matchSaved", params, .. } if params["name"]["key"] == "toast.manualSession"));
        assert_eq!(outs[2], Out::MatchesChanged);

        let list = core.store.lock().unwrap().list();
        assert_eq!(list.len(), 1);
        let rec = core.store.lock().unwrap().get(list[0]["id"].as_str().unwrap()).unwrap();
        assert_eq!(rec["source"], "manual");
        assert_eq!(rec["totals"]["actions"], 2);
        assert_eq!(rec["keyCounts"]["Q"], 1);
        assert_eq!(rec["appVersion"], "9.9.9");
        assert!(tmp.path().join("matches/index.json").exists());
        assert!(!core.stop_manual(t0 + 6_000.0).0, "nothing left to stop");
    }

    #[test]
    fn short_sessions_are_discarded() {
        let (_tmp, core) = core_with(json!({ "minSessionSec": 60 }));
        core.start_manual(1_000.0);
        let (_, outs) = core.stop_manual(31_400.0);
        assert!(matches!(&outs[1], Out::Toast { key: "toast.discarded", params, .. } if params["n"] == 30));
        assert!(core.store.lock().unwrap().list().is_empty());
    }

    #[test]
    fn state_has_the_app_state_shape() {
        let (_tmp, core) = core_with(json!({}));
        let s = core.state(0.0, json!({ "state": "stopped" }));
        for k in ["live", "hook", "liveClient", "focus", "focusPaused", "settings"] {
            assert!(s.get(k).is_some(), "{k}");
        }
        assert_eq!(s["live"]["recording"], false);
    }
}
