//! Riot Live Client Data API (read-only, never touches the game).
//!
//! - `parse_all_game_data`: twin of `src/shared/liveclient/parse.ts`, held equal by
//!   `tests/fixtures/liveclient-parity.json`.
//! - `Poller`: twin of the state machine in `src/main/liveclient/poller.ts`. It is pure (time and fetch
//!   results come in from outside), so the driver in `game.rs` owns the network and the clock.

use serde_json::{json, Map, Value};

use crate::log::log;

/// `a ?? b`: JavaScript's nullish coalescing over JSON values (missing and null both fall through).
fn nn(a: Option<&Value>) -> Option<&Value> {
    a.filter(|v| !v.is_null())
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn arr(v: Option<&Value>) -> &[Value] {
    v.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// Raw data → `GameInfo`; invalid or empty data → `None`.
pub fn parse_all_game_data(raw: &Value) -> Option<Value> {
    if !raw.is_object() {
        return None;
    }
    let game_data = raw.get("gameData").filter(|g| truthy(Some(g)))?;
    let all = arr(raw.get("allPlayers"));
    let players: Vec<Value> = all
        .iter()
        .map(|p| {
            let name = nn(p.get("riotId")).or(nn(p.get("riotIdGameName"))).or(nn(p.get("summonerName"))).cloned().unwrap_or(json!("?"));
            let champion = match nn(p.get("championName")) {
                Some(c) => c.clone(),
                None => {
                    let raw_name = nn(p.get("rawChampionName")).and_then(Value::as_str).unwrap_or("");
                    json!(raw_name.strip_prefix("game_character_displayname_").unwrap_or(raw_name))
                }
            };
            let team = nn(p.get("team")).cloned().unwrap_or(json!("?"));
            json!({ "name": name, "champion": champion, "team": team })
        })
        .collect();

    let empty = Value::Object(Map::new());
    let ap = nn(raw.get("activePlayer")).unwrap_or(&empty);
    let my_id = nn(ap.get("riotId")).or(nn(ap.get("summonerName"))).or(nn(ap.get("riotIdGameName"))).cloned().unwrap_or(json!(""));
    let same = |p: &Value, k: &str| truthy(p.get(k)) && p.get(k) == ap.get(k);
    let me = all.iter().find(|p| same(p, "riotId")).or_else(|| all.iter().find(|p| same(p, "summonerName"))).or_else(|| all.iter().find(|p| same(p, "riotIdGameName")));

    let events_raw = arr(raw.get("events").and_then(|e| nn(e.get("Events"))));
    let end = events_raw.iter().find(|e| e.get("EventName").and_then(Value::as_str) == Some("GameEnd"));
    let result = match end.and_then(|e| e.get("Result")).and_then(Value::as_str) {
        Some("Win") => json!("Win"),
        Some("Lose") => json!("Lose"),
        _ => Value::Null,
    };

    // Event names may be riotId ("Name#TAG"), riotIdGameName ("Name") or summonerName: match all of them
    let mut my_names: Vec<&Value> = Vec::new();
    for v in [ap.get("riotId"), ap.get("riotIdGameName"), ap.get("summonerName")]
        .into_iter()
        .chain(me.into_iter().flat_map(|m| [m.get("riotId"), m.get("riotIdGameName"), m.get("summonerName")]))
        .flatten()
    {
        if truthy(Some(v)) {
            my_names.push(v);
        }
    }
    let mine = |v: Option<&Value>| truthy(v) && v.is_some_and(|v| my_names.contains(&v));
    let assisted = |e: &Value| arr(e.get("Assisters")).iter().any(|a| my_names.contains(&a));

    let mut events = Vec::new();
    for e in events_raw {
        let t = e.get("EventTime").filter(|v| v.is_number()).cloned().unwrap_or(json!(0));
        let kind = match e.get("EventName").and_then(Value::as_str).unwrap_or("") {
            "GameStart" => Some("start"),
            "GameEnd" => Some("end"),
            "ChampionKill" => {
                if mine(e.get("KillerName")) {
                    Some("kill")
                } else if mine(e.get("VictimName")) {
                    Some("death")
                } else if assisted(e) {
                    Some("assist")
                } else {
                    None
                }
            }
            "TurretKilled" | "InhibKilled" => mine(e.get("KillerName")).then_some("turret"),
            "DragonKill" | "BaronKill" | "HeraldKill" | "HordeKill" | "AtakhanKill" => (mine(e.get("KillerName")) || assisted(e)).then_some("objective"),
            _ => None,
        };
        if let Some(kind) = kind {
            events.push(json!({ "t": t, "kind": kind }));
        }
    }

    let me_field = |k: &str| me.and_then(|m| nn(m.get(k))).cloned();
    let score = |k: &str| me.and_then(|m| m.get("scores")).and_then(|s| nn(s.get(k))).cloned().unwrap_or(json!(0));
    let mut info = Map::new();
    info.insert("gameMode".into(), nn(game_data.get("gameMode")).cloned().unwrap_or(json!("UNKNOWN")));
    info.insert("mapName".into(), nn(game_data.get("mapName")).cloned().unwrap_or(json!("")));
    info.insert("gameTime".into(), game_data.get("gameTime").filter(|v| v.is_number()).cloned().unwrap_or(json!(0)));
    info.insert("riotId".into(), my_id);
    info.insert("champion".into(), me_field("championName").unwrap_or(json!("")));
    info.insert("team".into(), me_field("team").unwrap_or(json!("")));
    info.insert("level".into(), me_field("level").or_else(|| nn(ap.get("level")).cloned()).unwrap_or(json!(0)));
    info.insert("kills".into(), score("kills"));
    info.insert("deaths".into(), score("deaths"));
    info.insert("assists".into(), score("assists"));
    info.insert("creepScore".into(), score("creepScore"));
    info.insert("result".into(), result);
    info.insert("players".into(), Value::Array(players));
    info.insert("events".into(), Value::Array(events));
    Some(Value::Object(info))
}

pub fn game_time(info: &Value) -> f64 {
    info.get("gameTime").and_then(Value::as_f64).unwrap_or(0.0)
}

fn has_game_ended(info: &Value) -> bool {
    !info.get("result").is_none_or(Value::is_null)
}

/// Is the game clock running? Between two samples the clock must advance by at least half the wall time
/// (and at least 0.25 s). On the loading screen it stands still.
pub fn clock_running(prev: Option<(f64, f64)>, game_time: f64, at: f64) -> bool {
    let Some((prev_time, prev_at)) = prev else { return false };
    let wall_sec = (at - prev_at) / 1000.0;
    if wall_sec <= 0.0 {
        return false;
    }
    game_time - prev_time >= (wall_sec * 0.5).max(0.25)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndReason {
    Event,
    ApiDown,
}

impl EndReason {
    pub fn as_str(self) -> &'static str {
        match self {
            EndReason::Event => "event",
            EndReason::ApiDown => "api-down",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum PollEvent {
    /// The API came up or went down
    Status,
    /// The game really started (clock running)
    Start(Value),
    /// Every successful poll
    Update(Value),
    /// GameEnd event, or the API did not answer `failures_to_end` times in a row. For `ApiDown` the end time
    /// is the last successful poll; the recording is cut there.
    End(Option<Value>, EndReason, f64),
}

/// State machine of `LiveClientPoller`.
#[derive(Debug)]
pub struct Poller {
    failures_to_end: u32,
    in_game: bool,
    started: bool,
    ended_by_event: bool,
    failures: u32,
    last_info: Option<Value>,
    last_error: Option<String>,
    last_success_at: f64,
    clock_sample: Option<(f64, f64)>,
}

impl Default for Poller {
    fn default() -> Self {
        Self::new(20)
    }
}

impl Poller {
    /// `failures_to_end`: the game counts as over after this many failed polls in a row (20 × 1 s).
    pub fn new(failures_to_end: u32) -> Self {
        Self {
            failures_to_end,
            in_game: false,
            started: false,
            ended_by_event: false,
            failures: 0,
            last_info: None,
            last_error: None,
            last_success_at: 0.0,
            clock_sample: None,
        }
    }

    pub fn is_in_game(&self) -> bool {
        self.in_game
    }

    /// The game started (clock running) and no GameEnd yet. The overlay needs it (phase 5).
    #[cfg(test)]
    pub fn is_running(&self) -> bool {
        self.in_game && self.started && !self.ended_by_event
    }

    pub fn last_info(&self) -> Option<&Value> {
        self.last_info.as_ref()
    }

    pub fn last_error(&self) -> Option<&str> {
        self.last_error.as_deref()
    }

    pub fn on_success(&mut self, raw: &Value, now: f64) -> Vec<PollEvent> {
        let mut out = Vec::new();
        self.failures = 0;
        self.last_error = None;
        let Some(info) = parse_all_game_data(raw) else { return out };
        self.last_info = Some(info.clone());
        self.last_success_at = now;
        if !self.in_game {
            self.in_game = true;
            self.started = false;
            self.ended_by_event = false;
            self.clock_sample = None;
            log(format!("live client: API up mode={} gameTime={}", info["gameMode"], info["gameTime"]));
            out.push(PollEvent::Status);
        }
        let gt = game_time(&info);
        let prev = self.clock_sample.replace((gt, now));
        if !self.started && clock_running(prev, gt, now) {
            self.started = true;
            log(format!("live client: game started mode={} gameTime={gt}", info["gameMode"]));
            out.push(PollEvent::Start(info.clone()));
        }
        out.push(PollEvent::Update(info.clone()));
        if self.started && !self.ended_by_event && has_game_ended(&info) {
            self.ended_by_event = true;
            log(format!("live client: GameEnd event result={}", info["result"]));
            out.push(PollEvent::End(Some(info), EndReason::Event, now));
        }
        out
    }

    pub fn on_failure(&mut self, message: String) -> Vec<PollEvent> {
        self.last_error = Some(message);
        if !self.in_game {
            return vec![];
        }
        self.failures += 1;
        if self.failures < self.failures_to_end {
            return vec![];
        }
        self.in_game = false;
        log(format!("live client: API down startedBefore={} endedByEvent={}", self.started, self.ended_by_event));
        let mut out = Vec::new();
        if self.started && !self.ended_by_event {
            out.push(PollEvent::End(self.last_info.clone(), EndReason::ApiDown, self.last_success_at));
        }
        self.started = false;
        self.ended_by_event = false;
        self.clock_sample = None;
        out.push(PollEvent::Status);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(time: f64, result: Option<&str>) -> Value {
        let mut events = vec![json!({ "EventName": "GameStart", "EventTime": 0.02 })];
        if let Some(r) = result {
            events.push(json!({ "EventName": "GameEnd", "EventTime": time, "Result": r }));
        }
        json!({
            "activePlayer": { "riotId": "Me#TR1" },
            "allPlayers": [{ "riotId": "Me#TR1", "championName": "Ahri", "team": "ORDER", "scores": { "kills": 1 } }],
            "events": { "Events": events },
            "gameData": { "gameMode": "CLASSIC", "gameTime": time }
        })
    }

    fn kinds(evs: &[PollEvent]) -> Vec<&'static str> {
        evs.iter()
            .map(|e| match e {
                PollEvent::Status => "status",
                PollEvent::Start(_) => "start",
                PollEvent::Update(_) => "update",
                PollEvent::End(_, EndReason::Event, _) => "end:event",
                PollEvent::End(_, EndReason::ApiDown, _) => "end:api-down",
            })
            .collect()
    }

    #[test]
    fn loading_screen_does_not_start_then_start_on_clock_and_end_on_game_end() {
        let mut p = Poller::new(3);
        assert_eq!(kinds(&p.on_success(&game(0.0, None), 0.0)), ["status", "update"]);
        assert_eq!(kinds(&p.on_success(&game(0.0, None), 1_000.0)), ["update"]);
        assert_eq!(kinds(&p.on_success(&game(1.0, None), 2_000.0)), ["start", "update"]);
        assert!(p.is_running());
        assert_eq!(kinds(&p.on_success(&game(2.0, Some("Win")), 3_000.0)), ["update", "end:event"]);
        assert!(!p.is_running());
        assert!(p.is_in_game());
    }

    #[test]
    fn api_drop_ends_after_three_failures_at_the_last_successful_poll() {
        let mut p = Poller::new(3);
        p.on_success(&game(10.0, None), 0.0);
        p.on_success(&game(11.0, None), 1_000.0);
        assert!(p.on_failure("down".into()).is_empty());
        assert!(p.on_failure("down".into()).is_empty());
        let evs = p.on_failure("down".into());
        assert_eq!(kinds(&evs), ["end:api-down", "status"]);
        assert!(matches!(evs[0], PollEvent::End(Some(_), EndReason::ApiDown, t) if t == 1_000.0));
        assert!(!p.is_in_game());
    }

    #[test]
    fn real_loading_screen_has_a_game_start_event_but_a_frozen_clock() {
        let mut p = Poller::new(3);
        for i in 0..60 {
            let evs = p.on_success(&game(0.03, None), f64::from(i) * 1_000.0);
            assert!(!kinds(&evs).contains(&"start"), "poll {i}");
        }
        assert!(p.is_in_game() && !p.is_running());
        assert_eq!(kinds(&p.on_success(&game(1.03, None), 60_000.0)), ["start", "update"]);
    }

    #[test]
    fn a_single_failure_does_not_end_the_game() {
        let mut p = Poller::new(3);
        p.on_success(&game(10.0, None), 0.0);
        p.on_success(&game(11.0, None), 1_000.0);
        assert!(p.on_failure("blip".into()).is_empty());
        assert_eq!(kinds(&p.on_success(&game(12.0, None), 2_000.0)), ["update"]);
        assert!(p.is_running());
    }

    #[test]
    fn opened_mid_match_starts_on_the_second_poll() {
        let mut p = Poller::new(3);
        assert_eq!(kinds(&p.on_success(&game(600.0, None), 0.0)), ["status", "update"]);
        assert_eq!(kinds(&p.on_success(&game(601.0, None), 1_000.0)), ["start", "update"]);
    }

    #[test]
    fn failures_without_a_game_are_silent() {
        let mut p = Poller::new(3);
        for _ in 0..10 {
            assert!(p.on_failure("refused".into()).is_empty());
        }
        assert_eq!(p.last_error(), Some("refused"));
    }

    #[test]
    fn clock_running_needs_real_progress() {
        assert!(!clock_running(None, 5.0, 1_000.0));
        assert!(clock_running(Some((10.0, 0.0)), 11.0, 1_000.0));
        assert!(!clock_running(Some((10.0, 0.0)), 10.0, 1_000.0));
        assert!(!clock_running(Some((10.0, 0.0)), 10.2, 1_000.0));
        assert!(!clock_running(Some((10.0, 1_000.0)), 12.0, 1_000.0));
        // After a failed poll 3 s have passed, so the clock must have moved about as far
        assert!(!clock_running(Some((10.0, 0.0)), 11.0, 3_000.0));
        assert!(clock_running(Some((10.0, 0.0)), 13.0, 3_000.0));
    }

    /// Replays `tests/fixtures/liveclient-parity.json` (written from the TypeScript parser by vitest).
    #[test]
    fn parser_matches_typescript() {
        let fx: Value = serde_json::from_str(include_str!("../tests/fixtures/liveclient-parity.json")).unwrap();
        for case in fx["cases"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let info = parse_all_game_data(&case["raw"]);
            assert_eq!(info.clone().unwrap_or(Value::Null), case["info"], "{name}: info");
            assert_eq!(serde_json::to_string(&info.clone().unwrap_or(Value::Null)).unwrap(), serde_json::to_string(&case["info"]).unwrap(), "{name}: key order");
        }
    }
}
