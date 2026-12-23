//! The headless core: metrics engine, sessions, the state of the game and the stores. Twin of
//! `src/main/session/manager.ts`.
//!
//! - The game started → automatic recording, if `autoRecord` is on and no manual session runs.
//! - GameEnd → the recording is saved with its result. API gone → the same after a grace time, unless the
//!   same match comes back.
//! - A manual session runs until the user stops it; a match that starts meanwhile adds its game info.
//!
//! Locking: the input hook only ever takes `live`, for a few microseconds per event, because a slow event
//! callback delays keyboard and mouse input system-wide. File I/O happens under `store` or `settings`, never
//! while `live` is held. No lock is taken while another one is held, except `live` under `autosave`.
//!
//! An open session is also written to `session-autosave.json` every 30 s, so a crash, a kill or a power cut
//! loses at most that much. The next start turns a file that was left behind into a normal match.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::engine::{to_match_record, MetricsEngine, SessionResult, Source};
use crate::focus::FocusState;
use crate::jsfmt::{js_round, num};
use crate::liveclient::{game_time, EndReason, PollEvent, Poller};
use crate::log::log;
use crate::overlay::OverlayInputs;
use crate::store::{load_settings, sanitize_settings_patch, save_settings, write_atomic, MatchStore};

/// How long to wait for the same match to come back after the API went down
pub const RECONNECT_GRACE_MS: f64 = 90_000.0;

/// How often the open session is written to disk
pub const AUTOSAVE_MS: u64 = 30_000;
const AUTOSAVE_FILE: &str = "session-autosave.json";

/// Something the UI should hear about. The app layer turns these into Tauri events.
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    SessionChanged,
    MatchesChanged,
    LiveClientStatus,
    /// The saved match has no result yet: look it up in the game's client
    ResultMissing { id: String },
    /// Toast text is translated in the renderer (`src/renderer/bridge/tauri.ts`), so the strings keep one
    /// source in `src/shared/i18n`. A param of the form `{ "key": "..." }` is itself translated.
    Toast { kind: &'static str, key: &'static str, params: Value },
    /// Usage statistics. Never account names or key data.
    Track { event: &'static str, props: Value },
}

fn track_started(source: Source, game: Option<&Value>) -> Out {
    let field = |key: &str| game.map(|g| g[key].clone()).unwrap_or_default();
    Out::Track {
        event: "match_started",
        props: json!({ "source": source.as_str(), "game_mode": field("gameMode"), "champion": field("champion") }),
    }
}

fn track_saved(s: &Value) -> Out {
    Out::Track {
        event: "match_ended",
        props: json!({
            "saved": true,
            "source": s["source"],
            "duration_sec": s["durationSec"],
            "game_mode": s["gameMode"],
            "champion": s["champion"],
            "result": s["result"],
            "apm_avg": s["apmAvg"],
            "apm_peak_60": s["apmPeak60"],
            "eapm_avg": s["eapmAvg"],
            "cps_avg": s["cpsAvg"],
            "cps_peak_1": s["cpsPeak1"]
        }),
    }
}

/// Everything the input path touches.
#[derive(Clone)]
struct Live {
    engine: MetricsEngine,
    active: Option<Active>,
    /// Latest info of the current match
    last_game: Option<Value>,
    pending_end: Option<PendingEnd>,
    focus: FocusState,
    /// Copy of the `focusFilter` setting
    focus_filter: bool,
}

#[derive(Clone)]
struct Active {
    source: Source,
    started_at: f64,
    game_at_start: Option<Value>,
}

/// The API went down during an automatic recording.
#[derive(Clone)]
struct PendingEnd {
    deadline: f64,
    ended_at: f64,
    game: Option<Value>,
}

/// A session taken out of `Live`, ready to be written.
struct Finished {
    source: Source,
    reason: String,
    result: SessionResult,
    game: Option<Value>,
    game_time_at_start: Option<f64>,
}

impl Live {
    fn is_auto(&self) -> bool {
        matches!(self.active, Some(Active { source: Source::Auto, .. }))
    }

    /// With the filter on, an automatic recording does not count while another application is in front.
    /// Manual sessions always count, and so does everything while the front application is unknown.
    fn focus_paused(&self) -> bool {
        self.focus_filter && self.is_auto() && self.focus.known && !self.focus.is_lol
    }

    fn begin(&mut self, source: Source, game: Option<Value>, count_modifiers: bool, now: f64) {
        self.engine.set_count_modifiers(count_modifiers);
        self.engine.start_session(now, source);
        self.active = Some(Active { source, started_at: now, game_at_start: game });
    }

    /// Ends the session at `ended_at` when that is a usable time, else now.
    fn take_finished(&mut self, reason: &str, now: f64, ended_at: Option<f64>) -> Option<Finished> {
        let active = self.active.take()?;
        self.pending_end = None;
        let end = ended_at.filter(|&t| t > active.started_at && t <= now).unwrap_or(now);
        let result = self.engine.stop_session(end);
        let game_time_at_start = active.game_at_start.as_ref().map(game_time);
        // The latest info of the same match has the result and the final KDA
        let same_player = |start: &Value| self.last_game.as_ref().filter(|last| last["riotId"] == start["riotId"]).cloned();
        let game = match active.game_at_start {
            Some(start) => same_player(&start).or(Some(start)),
            None if active.source == Source::Auto => self.last_game.clone(),
            None => None,
        };
        Some(Finished { source: active.source, reason: reason.to_owned(), result, game, game_time_at_start })
    }
}

/// Is `info` a later moment of the match `prev` comes from?
fn same_match(prev: Option<&Value>, info: &Value) -> bool {
    prev.is_some_and(|p| p["riotId"] == info["riotId"] && p["champion"] == info["champion"] && game_time(info) >= game_time(p) - 5.0)
}

pub struct Core {
    live: Mutex<Live>,
    poller: Mutex<Poller>,
    pub store: Mutex<MatchStore>,
    settings: Mutex<Map<String, Value>>,
    /// Held while the autosave file is written or removed
    autosave: Mutex<()>,
    data: PathBuf,
    app_version: String,
}

impl Core {
    pub fn open(data: &Path, app_version: &str) -> Self {
        let settings = load_settings(data);
        let live = Live {
            engine: MetricsEngine::new(flag(&settings, "countModifiers")),
            active: None,
            last_game: None,
            pending_end: None,
            focus: FocusState::unknown(),
            focus_filter: flag(&settings, "focusFilter"),
        };
        let mut store = MatchStore::open(data);
        recover_autosave(&data.join(AUTOSAVE_FILE), &mut store, min_session_sec(&settings));
        Self {
            live: Mutex::new(live),
            poller: Mutex::new(Poller::default()),
            store: Mutex::new(store),
            settings: Mutex::new(settings),
            autosave: Mutex::new(()),
            data: data.to_owned(),
            app_version: app_version.to_owned(),
        }
    }

    // ── settings ──

    pub fn settings(&self) -> Map<String, Value> {
        self.settings.lock().unwrap().clone()
    }

    fn setting_on(&self, key: &str) -> bool {
        flag(&self.settings.lock().unwrap(), key)
    }

    /// Applies the known keys of `patch` and writes settings.json. Nothing changes when it cannot be written.
    pub fn update_settings(&self, patch: &Value) -> std::io::Result<Map<String, Value>> {
        let next = {
            let mut settings = self.settings.lock().unwrap();
            let mut next = settings.clone();
            next.extend(sanitize_settings_patch(patch));
            save_settings(&self.data, &next)?;
            *settings = next.clone();
            next
        };
        let mut live = self.live.lock().unwrap();
        live.engine.set_count_modifiers(flag(&next, "countModifiers"));
        live.focus_filter = flag(&next, "focusFilter");
        Ok(next)
    }

    /// What decides whether the overlay is shown.
    pub fn overlay_inputs(&self) -> OverlayInputs {
        let enabled = self.setting_on("overlay");
        let running = self.poller.lock().unwrap().is_running();
        let live = self.live.lock().unwrap();
        OverlayInputs { enabled, running, focus_known: live.focus.known, focus_is_lol: live.focus.is_lol }
    }

    /// Should input be listened to now? Always, or only during a match or a session.
    pub fn wants_input(&self) -> bool {
        self.setting_on("listenAlways") || self.poller.lock().unwrap().is_in_game() || self.has_active()
    }

    // ── input (called from the hook thread) ──

    pub fn key_down(&self, code: u32, t: f64) {
        let mut live = self.live.lock().unwrap();
        if !live.focus_paused() {
            live.engine.key_down(code, t);
        }
    }

    pub fn key_up(&self, code: u32) {
        self.live.lock().unwrap().engine.key_up(code);
    }

    pub fn mouse_down(&self, button: u32, t: f64) {
        let mut live = self.live.lock().unwrap();
        if !live.focus_paused() {
            live.engine.mouse_down(button, t);
        }
    }

    pub fn release_all_keys(&self) {
        self.live.lock().unwrap().engine.release_all_keys();
    }

    /// Another application came to the front. Held keys are forgotten, so that the next press counts.
    pub fn focus_changed(&self, focus: FocusState) -> Vec<Out> {
        let mut live = self.live.lock().unwrap();
        live.focus = focus;
        live.engine.release_all_keys();
        vec![Out::SessionChanged]
    }

    // ── the game ──

    /// One answer (or failure) of the Live Client API.
    pub fn polled(&self, answer: Result<Value, String>, now: f64) -> Vec<Out> {
        let events = {
            let mut poller = self.poller.lock().unwrap();
            match answer {
                Ok(raw) => poller.on_success(&raw, now),
                Err(message) => poller.on_failure(message),
            }
        };
        events.into_iter().flat_map(|e| self.on_poll_event(e, now)).collect()
    }

    fn on_poll_event(&self, event: PollEvent, now: f64) -> Vec<Out> {
        match event {
            PollEvent::Status => vec![Out::LiveClientStatus],
            PollEvent::Start(info) => {
                let mut outs = self.game_started(info, now);
                outs.push(Out::LiveClientStatus);
                outs
            }
            PollEvent::Update(info) => {
                let mut live = self.live.lock().unwrap();
                // While waiting for a match to come back, the loading screen of the next one must not replace
                // the info of the match that is about to be saved
                if live.pending_end.as_ref().is_none_or(|p| same_match(p.game.as_ref(), &info)) {
                    live.last_game = Some(info);
                }
                vec![]
            }
            PollEvent::End(info, reason, ended_at) => self.game_ended(info, reason, ended_at, now),
        }
    }

    fn game_started(&self, info: Value, now: f64) -> Vec<Out> {
        let auto_record = self.setting_on("autoRecord");
        let count_modifiers = self.setting_on("countModifiers");
        let mut live = self.live.lock().unwrap();
        let mut previous = None;
        if let Some(pending) = live.pending_end.take() {
            if same_match(pending.game.as_ref(), &info) {
                live.last_game = Some(info);
                drop(live);
                log("session: the same match is back, recording goes on");
                return vec![Out::SessionChanged];
            }
            previous = live.take_finished("api-down", now, Some(pending.ended_at));
        }
        live.last_game = Some(info.clone());
        let mut began = None;
        match &mut live.active {
            Some(active) => {
                if active.game_at_start.is_none() {
                    active.game_at_start = Some(info);
                }
            }
            None if auto_record => {
                began = Some(track_started(Source::Auto, Some(&info)));
                live.begin(Source::Auto, Some(info), count_modifiers, now);
            }
            None => {}
        }
        drop(live);
        let mut outs = previous.map(|f| self.write(f)).unwrap_or_default();
        if let Some(track) = began {
            log("session: started auto");
            outs.extend([Out::SessionChanged, track]);
        }
        outs
    }

    fn game_ended(&self, info: Option<Value>, reason: EndReason, ended_at: f64, now: f64) -> Vec<Out> {
        let mut live = self.live.lock().unwrap();
        if info.is_some() {
            live.last_game.clone_from(&info);
        }
        if !live.is_auto() {
            return vec![];
        }
        if reason == EndReason::ApiDown {
            live.pending_end = Some(PendingEnd { deadline: now + RECONNECT_GRACE_MS, ended_at, game: info });
            drop(live);
            log(format!("session: API down, waiting {} s for the match to come back", RECONNECT_GRACE_MS / 1000.0));
            return vec![];
        }
        let finished = live.take_finished(reason.as_str(), now, Some(ended_at));
        drop(live);
        finished.map(|f| self.write(f)).unwrap_or_default()
    }

    // ── sessions ──

    pub fn has_active(&self) -> bool {
        self.live.lock().unwrap().active.is_some()
    }

    /// Call regularly: ends a recording whose match did not come back in time.
    pub fn end_overdue(&self, now: f64) -> Vec<Out> {
        let mut live = self.live.lock().unwrap();
        let Some(ended_at) = live.pending_end.as_ref().filter(|p| now >= p.deadline).map(|p| p.ended_at) else { return vec![] };
        let finished = live.take_finished("api-down", now, Some(ended_at));
        drop(live);
        finished.map(|f| self.write(f)).unwrap_or_default()
    }

    pub fn start_manual(&self, now: f64) -> (bool, Vec<Out>) {
        let count_modifiers = self.setting_on("countModifiers");
        let game = {
            let poller = self.poller.lock().unwrap();
            poller.last_info().filter(|_| poller.is_in_game()).cloned()
        };
        let mut live = self.live.lock().unwrap();
        if live.active.is_some() {
            return (false, vec![]);
        }
        let track = track_started(Source::Manual, game.as_ref());
        live.begin(Source::Manual, game, count_modifiers, now);
        drop(live);
        log("session: started manual");
        (true, vec![Out::SessionChanged, track])
    }

    pub fn stop_manual(&self, now: f64) -> (bool, Vec<Out>) {
        let mut live = self.live.lock().unwrap();
        if !matches!(live.active, Some(Active { source: Source::Manual, .. })) {
            return (false, vec![]);
        }
        let finished = live.take_finished("manual-stop", now, None);
        drop(live);
        (true, finished.map(|f| self.write(f)).unwrap_or_default())
    }

    /// On quit: save the open session, if any.
    pub fn finish_active(&self, reason: &str, now: f64) -> Vec<Out> {
        let mut live = self.live.lock().unwrap();
        let ended_at = live.pending_end.as_ref().map(|p| p.ended_at);
        let finished = live.take_finished(reason, now, ended_at);
        drop(live);
        finished.map(|f| self.write(f)).unwrap_or_default()
    }

    /// Writes the open session, if any, to the autosave file. Call every `AUTOSAVE_MS`.
    pub fn autosave(&self, now: f64) {
        let _file = self.autosave.lock().unwrap();
        // Input only waits for the copy
        let mut copy = self.live.lock().unwrap().clone();
        let ended_at = copy.pending_end.as_ref().map(|p| p.ended_at);
        let Some(f) = copy.take_finished("autosave", now, ended_at) else { return };
        let rec = to_match_record(&f.result, f.source, f.game.as_ref(), &self.app_version, f.game_time_at_start);
        if let Err(e) = write_atomic(&self.data.join(AUTOSAVE_FILE), &rec.to_string()) {
            log(format!("session: autosave failed: {e}"));
        }
    }

    fn drop_autosave(&self) {
        let _file = self.autosave.lock().unwrap();
        let _ = std::fs::remove_file(self.data.join(AUTOSAVE_FILE));
    }

    /// Writes a finished session, unless it was too short.
    fn write(&self, f: Finished) -> Vec<Out> {
        let (source, reason) = (f.source.as_str(), &f.reason);
        let min = min_session_sec(&self.settings.lock().unwrap());
        if f.result.duration_sec < min {
            self.drop_autosave();
            log(format!("session: too short, discarded source={source} reason={reason} durationSec={} min={min}", f.result.duration_sec));
            let sec = num(js_round(f.result.duration_sec));
            return vec![
                Out::SessionChanged,
                Out::Toast { kind: "info", key: "toast.discarded", params: json!({ "n": sec }) },
                Out::Track { event: "match_ended", props: json!({ "saved": false, "reason": "too-short", "duration_sec": sec }) },
            ];
        }
        let rec = to_match_record(&f.result, f.source, f.game.as_ref(), &self.app_version, f.game_time_at_start);
        let id = rec["id"].as_str().unwrap_or_default().to_owned();
        let saved = self.store.lock().unwrap().save(&rec);
        match saved {
            Ok(summary) => {
                self.drop_autosave();
                log(format!("session: finished source={source} reason={reason} id={id} apmAvg={} result={}", rec["apm"]["avg"], rec["game"]["result"]));
                let champion = summary["champion"].as_str().filter(|c| !c.is_empty());
                let name = champion.map_or_else(|| json!({ "key": "toast.manualSession" }), |c| json!(c));
                let mut outs = vec![
                    Out::SessionChanged,
                    Out::Toast { kind: "ok", key: "toast.matchSaved", params: json!({ "name": name, "apm": summary["apmAvg"] }) },
                    Out::MatchesChanged,
                    track_saved(&summary),
                ];
                if summary["result"].is_null() && champion.is_some() {
                    outs.push(Out::ResultMissing { id });
                }
                outs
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

    /// `AppState` for the UI. Also moves the engine forward: ticks update the session peaks.
    pub fn state(&self, now: f64, hook: Value) -> Value {
        let (stats, focus, paused) = {
            let mut live = self.live.lock().unwrap();
            (live.engine.tick(now), live.focus.to_json(), live.focus_paused())
        };
        let live_client = {
            let p = self.poller.lock().unwrap();
            json!({ "inGame": p.is_in_game(), "lastError": p.last_error(), "game": p.last_info() })
        };
        json!({
            "live": stats,
            "hook": hook,
            "liveClient": live_client,
            "focus": focus,
            "focusPaused": paused,
            "settings": self.settings()
        })
    }
}

fn min_session_sec(settings: &Map<String, Value>) -> f64 {
    settings.get("minSessionSec").and_then(Value::as_f64).unwrap_or(60.0)
}

/// The app did not get to finish its last session: save what the autosave file has.
fn recover_autosave(file: &Path, store: &mut MatchStore, min: f64) {
    let Ok(text) = std::fs::read_to_string(file) else { return };
    let rec: Value = serde_json::from_str(&text).unwrap_or_default();
    let id = rec["id"].as_str().unwrap_or_default();
    // Already in the store: the session was finished normally and only the file stayed behind
    if store.get(id).is_none() && rec["durationSec"].as_f64().is_some_and(|sec| sec >= min) {
        match store.save(&rec) {
            Ok(_) => log(format!("session: recovered from the autosave id={id} durationSec={}", rec["durationSec"])),
            Err(e) => {
                // Keep the file, the next start tries again
                log(format!("session: could not recover the autosave id={id}: {e}"));
                return;
            }
        }
    }
    let _ = std::fs::remove_file(file);
}

/// A boolean setting. `load_settings` guarantees that every known key is there.
fn flag(settings: &Map<String, Value>, key: &str) -> bool {
    settings.get(key).and_then(Value::as_bool).unwrap_or(false)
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

    #[test]
    fn a_killed_app_recovers_the_open_session_from_the_autosave() {
        let (tmp, core) = core_with(json!({ "minSessionSec": 60 }));
        let file = tmp.path().join(AUTOSAVE_FILE);
        let t0 = 1_797_640_000_000.0;
        core.autosave(t0);
        assert!(!file.exists(), "nothing is open");
        core.start_manual(t0);
        core.key_down(16, t0 + 100.0);
        core.autosave(t0 + 90_000.0);
        assert!(file.exists());
        assert!(core.has_active(), "the session goes on");
        core.mouse_down(1, t0 + 95_000.0);
        drop(core); // killed

        let core = Core::open(tmp.path(), "9.9.9");
        let list = core.store.lock().unwrap().list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["durationSec"], 90);
        assert!(!file.exists());
        drop(core);
        assert_eq!(Core::open(tmp.path(), "9.9.9").store.lock().unwrap().list().len(), 1, "recovered once");
    }

    #[test]
    fn the_autosave_goes_away_with_the_session_and_never_replaces_a_finished_one() {
        let (tmp, core) = core_with(json!({ "minSessionSec": 60 }));
        let file = tmp.path().join(AUTOSAVE_FILE);
        let t0 = 1_797_640_000_000.0;
        core.start_manual(t0);
        core.autosave(t0 + 70_000.0);
        let stale = std::fs::read(&file).unwrap();
        core.stop_manual(t0 + 100_000.0);
        assert!(!file.exists());

        std::fs::write(&file, stale).unwrap();
        let core = Core::open(tmp.path(), "9.9.9");
        assert_eq!(core.store.lock().unwrap().list()[0]["durationSec"], 100);
        assert!(!file.exists());

        // Too short, and not even JSON: dropped
        core.start_manual(t0 + 200_000.0);
        core.autosave(t0 + 230_000.0);
        drop(core);
        assert_eq!(Core::open(tmp.path(), "9.9.9").store.lock().unwrap().list().len(), 1);
        std::fs::write(&file, "{").unwrap();
        assert_eq!(Core::open(tmp.path(), "9.9.9").store.lock().unwrap().list().len(), 1);
        assert!(!file.exists());
    }

    #[test]
    fn the_overlay_follows_the_setting_the_match_clock_and_the_focus() {
        let (_tmp, core) = core_with(json!({ "overlay": true }));
        assert!(!core.overlay_inputs().should_show(), "no match");
        let poll = |t: f64, now: f64| {
            core.polled(Ok(json!({ "gameData": { "gameTime": t }, "events": { "Events": [] }, "allPlayers": [] })), now);
        };
        poll(0.03, 0.0);
        assert!(!core.overlay_inputs().should_show(), "loading screen");
        poll(5.0, 1_000.0);
        poll(6.0, 2_000.0);
        assert!(core.overlay_inputs().should_show());
        core.focus_changed(FocusState { known: true, is_lol: false, app: "App".into(), id: "id".into() });
        assert!(!core.overlay_inputs().should_show());
        core.focus_changed(FocusState::unknown());
        core.update_settings(&json!({ "overlay": false })).unwrap();
        assert!(!core.overlay_inputs().should_show());
    }

    #[test]
    fn usage_statistics_have_the_electron_properties_and_nothing_personal() {
        let (_tmp, core) = core_with(json!({ "minSessionSec": 60 }));
        let tracked = |outs: Vec<Out>| -> Vec<(&'static str, Value)> {
            outs.into_iter().filter_map(|o| if let Out::Track { event, props } = o { Some((event, props)) } else { None }).collect()
        };
        let game = info(json!({ "riotId": "Someone#EUW" }));
        let started = tracked(core.game_started(game.clone(), T0));
        assert_eq!(started, [("match_started", json!({ "source": "auto", "game_mode": "CLASSIC", "champion": "Ahri" }))]);
        core.key_down(Q, T0 + 100.0);
        let ended = tracked(core.game_ended(Some(game), EndReason::Event, T0 + 90_000.0, T0 + 90_000.0));
        assert_eq!(ended.len(), 1);
        let (event, props) = &ended[0];
        assert_eq!(*event, "match_ended");
        let keys: Vec<&str> = props.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(
            keys,
            ["saved", "source", "duration_sec", "game_mode", "champion", "result", "apm_avg", "apm_peak_60", "eapm_avg", "cps_avg", "cps_peak_1"]
        );
        assert_eq!(props["duration_sec"], 90);
        assert!(!props.to_string().contains("Someone"));

        assert_eq!(tracked(core.start_manual(T0).1), [("match_started", json!({ "source": "manual", "game_mode": null, "champion": null }))]);
        let short = tracked(core.stop_manual(T0 + 30_400.0).1);
        assert_eq!(short, [("match_ended", json!({ "saved": false, "reason": "too-short", "duration_sec": 30 }))]);
    }

    // ── same cases as src/main/session/manager.test.ts ──

    const T0: f64 = 1_793_754_000_000.0;
    const Q: u32 = 16;
    const W: u32 = 17;

    fn info(over: Value) -> Value {
        let mut v = json!({
            "gameMode": "CLASSIC", "mapName": "Map11", "gameTime": 10, "riotId": "A#1", "champion": "Ahri", "team": "ORDER",
            "level": 1, "kills": 0, "deaths": 0, "assists": 0, "creepScore": 0, "result": null, "players": [], "events": []
        });
        v.as_object_mut().unwrap().extend(over.as_object().unwrap().clone());
        v
    }

    /// Core plus a clock, so the cases read like the TypeScript ones.
    struct Rig {
        core: Core,
        now: f64,
        outs: Vec<Out>,
        tmp: tempfile::TempDir,
    }

    impl Rig {
        fn new(settings: Value) -> Self {
            let mut s = json!({ "minSessionSec": 0 });
            s.as_object_mut().unwrap().extend(settings.as_object().unwrap().clone());
            let (tmp, core) = core_with(s);
            Self { core, now: T0, outs: vec![], tmp }
        }
        fn advance(&mut self, ms: f64) {
            self.now += ms;
            let outs = self.core.end_overdue(self.now);
            self.outs.extend(outs);
        }
        fn event(&mut self, e: PollEvent) {
            let outs = self.core.on_poll_event(e, self.now);
            self.outs.extend(outs);
        }
        fn start(&mut self, over: Value) {
            self.event(PollEvent::Start(info(over)));
        }
        fn update(&mut self, over: Value) {
            self.event(PollEvent::Update(info(over)));
        }
        fn game_end(&mut self, over: Value) {
            self.event(PollEvent::End(Some(info(over)), EndReason::Event, self.now));
        }
        fn api_down(&mut self, over: Value, ended_at: f64) {
            self.event(PollEvent::End(Some(info(over)), EndReason::ApiDown, ended_at));
        }
        fn press(&self, code: u32) {
            self.core.key_down(code, self.now);
            self.core.key_up(code);
        }
        fn front(&self, known: bool, is_lol: bool) {
            self.core.focus_changed(FocusState { known, is_lol, app: "App".into(), id: "id".into() });
        }
        fn paused(&self) -> bool {
            self.core.live.lock().unwrap().focus_paused()
        }
        fn active(&self) -> Option<Source> {
            self.core.live.lock().unwrap().active.as_ref().map(|a| a.source)
        }
        fn waiting(&self) -> bool {
            self.core.live.lock().unwrap().pending_end.is_some()
        }
        /// Saved records, oldest first
        fn saved(&self) -> Vec<Value> {
            let store = self.core.store.lock().unwrap();
            let mut recs: Vec<Value> = store.list().iter().filter_map(|s| store.get(s["id"].as_str().unwrap())).collect();
            recs.reverse();
            recs
        }
    }

    #[test]
    fn match_start_records_automatically_and_game_end_saves_with_the_result() {
        let mut r = Rig::new(json!({}));
        r.start(json!({}));
        assert_eq!(r.active(), Some(Source::Auto));
        for _ in 0..30 {
            r.press(Q);
            r.core.mouse_down(2, r.now);
            r.advance(1_000.0);
        }
        r.update(json!({ "gameTime": 40, "kills": 2 }));
        r.game_end(json!({ "gameTime": 41, "kills": 2, "result": "Win" }));
        assert_eq!(r.active(), None);
        let saved = r.saved();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0]["source"], "auto");
        assert_eq!(saved[0]["game"]["result"], "Win");
        assert_eq!(saved[0]["resultSource"], "live-client");
        assert_eq!(saved[0]["game"]["kills"], 2);
        assert_eq!(saved[0]["gameTimeAtStart"], 10);
        assert_eq!((&saved[0]["totals"]["actions"], &saved[0]["totals"]["keys"], &saved[0]["totals"]["clicks"]), (&json!(60), &json!(30), &json!(30)));
        assert_eq!(saved[0]["durationSec"], 30);
        assert!(r.outs.iter().any(|o| matches!(o, Out::Toast { key: "toast.matchSaved", params, .. } if params["name"] == "Ahri")));
        assert!(!r.outs.iter().any(|o| matches!(o, Out::ResultMissing { .. })));
    }

    #[test]
    fn api_down_waits_90_s_then_ends_at_the_last_answer_and_trims_later_actions() {
        let mut r = Rig::new(json!({}));
        r.start(json!({}));
        for _ in 0..30 {
            r.press(Q);
            r.advance(1_000.0);
        }
        r.api_down(json!({}), T0 + 20_000.0);
        assert!(r.saved().is_empty());
        assert!(r.waiting());
        r.advance(RECONNECT_GRACE_MS - 1.0);
        assert!(r.waiting());
        r.advance(2.0);
        let saved = r.saved();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0]["durationSec"], 20);
        assert_eq!(saved[0]["perSecondActions"].as_array().unwrap().len(), 20);
        assert_eq!(saved[0]["totals"]["actions"], 30, "the total is not trimmed, the buckets are");
        assert_eq!(saved[0]["gameTimeAtStart"], 10);
        let id = saved[0]["id"].as_str().unwrap().to_owned();
        assert!(r.outs.contains(&Out::ResultMissing { id }), "the result is looked up later");
    }

    #[test]
    fn the_same_match_coming_back_continues_as_one_record() {
        let mut r = Rig::new(json!({}));
        r.start(json!({ "gameTime": 100 }));
        r.advance(30_000.0);
        r.api_down(json!({ "gameTime": 130 }), r.now);
        r.advance(40_000.0);
        r.start(json!({ "gameTime": 175 }));
        assert!(!r.waiting());
        assert_eq!(r.active(), Some(Source::Auto));
        assert!(r.saved().is_empty());
        r.press(Q);
        r.advance(30_000.0);
        r.game_end(json!({ "gameTime": 205, "result": "Win" }));
        let saved = r.saved();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0]["durationSec"], 100);
        assert_eq!(saved[0]["game"]["result"], "Win");
    }

    #[test]
    fn another_match_after_a_drop_closes_the_old_session_and_starts_a_new_one() {
        let mut r = Rig::new(json!({}));
        r.start(json!({}));
        r.advance(10_000.0);
        r.api_down(json!({}), r.now);
        r.advance(5_000.0);
        // Loading screen of the next match: answers arrive before its clock runs
        r.update(json!({ "champion": "Jinx", "gameTime": 0 }));
        r.start(json!({ "champion": "Jinx", "gameTime": 3 }));
        let saved = r.saved();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0]["game"]["champion"], "Ahri");
        assert_eq!(saved[0]["durationSec"], 10);
        assert_eq!(r.active(), Some(Source::Auto));
    }

    #[test]
    fn a_loading_screen_during_the_wait_does_not_replace_the_old_match() {
        let mut r = Rig::new(json!({}));
        r.start(json!({}));
        r.advance(10_000.0);
        r.api_down(json!({}), r.now);
        r.update(json!({ "champion": "Jinx", "gameTime": 0 }));
        r.advance(RECONNECT_GRACE_MS);
        assert_eq!(r.saved()[0]["game"]["champion"], "Ahri");
    }

    #[test]
    fn quitting_while_waiting_saves_the_session() {
        let mut r = Rig::new(json!({}));
        r.start(json!({}));
        r.advance(10_000.0);
        r.api_down(json!({}), r.now);
        r.advance(5_000.0);
        r.core.finish_active("quit", r.now);
        assert_eq!(r.saved().len(), 1);
        assert_eq!(r.saved()[0]["durationSec"], 10);
        assert!(!r.waiting());
    }

    #[test]
    fn a_record_that_cannot_be_written_is_announced_and_the_session_closes() {
        let mut r = Rig::new(json!({}));
        // A file where the folder should be
        std::fs::write(r.tmp.path().join("matches"), "x").unwrap();
        r.start(json!({}));
        r.advance(5_000.0);
        r.game_end(json!({}));
        assert!(r.outs.iter().any(|o| matches!(o, Out::Toast { kind: "warn", key: "toast.saveError", .. })));
        assert_eq!(r.active(), None);
    }

    #[test]
    fn finish_active_saves_the_open_session_once() {
        let mut r = Rig::new(json!({}));
        r.start(json!({}));
        r.advance(3_000.0);
        r.core.finish_active("quit", r.now);
        assert_eq!(r.saved().len(), 1);
        r.core.finish_active("quit", r.now);
        assert_eq!(r.saved().len(), 1);
    }

    #[test]
    fn focus_filter_ignores_input_while_lol_is_not_in_front_but_not_in_manual_sessions() {
        let mut r = Rig::new(json!({}));
        r.front(true, true);
        r.start(json!({}));
        r.press(Q);
        r.front(true, false);
        assert!(r.paused());
        assert_eq!(r.core.state(r.now, Value::Null)["focusPaused"], true);
        r.press(Q);
        r.core.mouse_down(1, r.now);
        r.front(true, true);
        r.press(W);
        r.advance(5_000.0);
        r.game_end(json!({ "result": "Win" }));
        assert_eq!(r.saved()[0]["totals"]["actions"], 2);

        r.front(true, false);
        r.core.start_manual(r.now);
        assert!(!r.paused());
        r.press(Q);
        r.advance(5_000.0);
        r.core.stop_manual(r.now);
        assert_eq!(r.saved()[1]["totals"]["actions"], 1);
    }

    #[test]
    fn everything_counts_with_the_filter_off_or_an_unknown_front_app() {
        let mut a = Rig::new(json!({ "focusFilter": false }));
        a.front(true, false);
        a.start(json!({}));
        assert!(!a.paused());
        let mut b = Rig::new(json!({}));
        b.front(false, true);
        b.start(json!({}));
        assert!(!b.paused());
        // The setting also works during a match
        b.front(true, false);
        assert!(b.paused());
        b.core.update_settings(&json!({ "focusFilter": false })).unwrap();
        assert!(!b.paused());
    }

    #[test]
    fn a_very_short_session_is_discarded() {
        let mut r = Rig::new(json!({ "minSessionSec": 60 }));
        r.start(json!({}));
        r.advance(10_000.0);
        r.game_end(json!({}));
        assert!(r.saved().is_empty());
        assert!(r.outs.iter().any(|o| matches!(o, Out::Toast { key: "toast.discarded", params, .. } if params["n"] == 10)));
    }

    #[test]
    fn with_auto_record_off_a_match_does_not_start_a_recording() {
        let mut r = Rig::new(json!({ "autoRecord": false }));
        r.start(json!({}));
        assert_eq!(r.active(), None);
    }

    #[test]
    fn a_manual_session_survives_a_match_and_gets_its_game_info() {
        let mut r = Rig::new(json!({}));
        assert!(r.core.start_manual(r.now).0);
        assert!(!r.core.start_manual(r.now).0);
        r.advance(5_000.0);
        r.start(json!({}));
        assert_eq!(r.active(), Some(Source::Manual));
        r.press(W);
        r.advance(5_000.0);
        r.game_end(json!({ "result": "Lose" }));
        assert_eq!(r.active(), Some(Source::Manual), "the end of the match does not close it");
        assert!(r.core.stop_manual(r.now).0);
        let saved = r.saved();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0]["source"], "manual");
        assert_eq!(saved[0]["game"]["champion"], "Ahri");
        assert_eq!(saved[0]["game"]["result"], "Lose");
        assert_eq!(saved[0]["durationSec"], 10);
        assert!(!r.core.stop_manual(r.now).0);
    }

    // ── the whole way from API answers ──

    fn answer(clock: f64) -> Result<Value, String> {
        Ok(json!({
            "activePlayer": { "riotId": "A#1" },
            "allPlayers": [{ "riotId": "A#1", "championName": "Ahri", "team": "ORDER" }],
            "events": { "Events": [{ "EventName": "GameStart", "EventTime": 0 }] },
            "gameData": { "gameMode": "CLASSIC", "gameTime": clock }
        }))
    }

    #[test]
    fn input_is_wanted_only_around_a_match_with_listen_always_off() {
        let (_tmp, core) = core_with(json!({ "listenAlways": false }));
        assert!(!core.wants_input());
        core.polled(Err("refused".into()), T0);
        assert!(!core.wants_input());
        assert!(core.polled(answer(0.0), T0 + 1_000.0).contains(&Out::LiveClientStatus));
        assert!(core.wants_input(), "from the loading screen on");
        assert!(!core.has_active(), "but nothing is recorded there");
        core.polled(answer(0.0), T0 + 2_000.0);
        assert!(!core.has_active());
        core.polled(answer(1.0), T0 + 3_000.0);
        assert!(core.has_active());
        let s = core.state(T0 + 3_000.0, Value::Null);
        assert_eq!(s["liveClient"]["inGame"], true);
        assert_eq!(s["liveClient"]["game"]["champion"], "Ahri");

        for i in 0..20 {
            core.polled(Err("refused".into()), T0 + 4_000.0 + f64::from(i) * 1_000.0);
        }
        assert!(core.wants_input(), "the recording waits for the match to come back");
        core.end_overdue(T0 + 24_000.0 + RECONNECT_GRACE_MS);
        assert!(!core.wants_input());

        core.start_manual(T0 + 200_000.0);
        assert!(core.wants_input());
        core.stop_manual(T0 + 201_000.0);
        assert!(!core.wants_input());
        core.update_settings(&json!({ "listenAlways": true })).unwrap();
        assert!(core.wants_input());
    }

    #[test]
    fn settings_updates_are_cleaned_applied_and_written() {
        let (tmp, core) = core_with(json!({ "futureField": 1 }));
        let s = core.update_settings(&json!({ "minSessionSec": 30, "bogus": true, "overlay": 3 })).unwrap();
        assert_eq!((&s["minSessionSec"], &s["overlay"], &s["futureField"]), (&json!(30), &json!(true), &json!(1)));
        assert!(!s.contains_key("bogus"));
        assert_eq!(core.settings(), s);
        assert_eq!(load_settings(tmp.path()), s);
    }
}
