//! Rust twin of `src/shared/metrics/engine.ts` and `rolling.ts`, plus `toMatchRecord` and
//! `summarize.ts#toSummary`. The TypeScript code stays the reference: `tests/fixtures/engine-parity.json`
//! is written by vitest from the TypeScript engine and replayed here (see `parity` tests below).
//!
//! Times are milliseconds as `f64`, like `Date.now()` in TypeScript, so every division and rounding gives
//! the same result.

use serde_json::{json, Map, Value};

use crate::jsfmt::{iso_from_ms, js_key_order, js_number_string, num, round1, round2};
use crate::keymap::{is_modifier, key_label, mouse_button, MouseButton};

/// The same input repeated within this time is not "effective" (EAPM).
pub const EAPM_REPEAT_MS: f64 = 100.0;

/// Sliding-window counter of timestamps (`RollingCounter`).
#[derive(Debug)]
pub struct RollingCounter {
    times: Vec<f64>,
    head: usize,
    max_window_ms: f64,
}

impl RollingCounter {
    pub fn new(max_window_ms: f64) -> Self {
        Self { times: Vec::new(), head: 0, max_window_ms }
    }

    pub fn push(&mut self, t: f64) {
        self.times.push(t);
        self.prune(t);
    }

    /// Events in `(now - window_ms, now]`.
    pub fn count(&mut self, now: f64, window_ms: f64) -> u32 {
        self.prune(now);
        let from = now - window_ms;
        let mut n = 0;
        for &t in self.times[self.head..].iter().rev() {
            if t > from {
                n += 1;
            } else {
                break;
            }
        }
        n
    }

    fn prune(&mut self, now: f64) {
        let cutoff = now - self.max_window_ms;
        while self.head < self.times.len() && self.times[self.head] <= cutoff {
            self.head += 1;
        }
        if self.head > 1024 && self.head > self.times.len() / 2 {
            self.times.drain(..self.head);
            self.head = 0;
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// Started by a detected match (phase 4)
    #[cfg_attr(not(test), allow(dead_code))]
    Auto,
    Manual,
}

impl Source {
    pub fn as_str(self) -> &'static str {
        match self {
            Source::Auto => "auto",
            Source::Manual => "manual",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Clicks {
    pub left: f64,
    pub right: f64,
    pub middle: f64,
    pub other: f64,
}

impl Clicks {
    fn add(&mut self, b: MouseButton) {
        match b {
            MouseButton::Left => self.left += 1.0,
            MouseButton::Right => self.right += 1.0,
            MouseButton::Middle => self.middle += 1.0,
            MouseButton::Other => self.other += 1.0,
        }
    }

    pub fn to_json(self) -> Value {
        json!({ "left": num(self.left), "right": num(self.right), "middle": num(self.middle), "other": num(self.other) })
    }
}

/// `SessionResult`
#[derive(Debug, Clone)]
pub struct SessionResult {
    pub started_at: f64,
    pub ended_at: f64,
    pub duration_sec: f64,
    pub totals: Value,
    pub clicks: Clicks,
    pub apm: Value,
    pub cps: Value,
    pub per_second_actions: Vec<f64>,
    pub per_second_clicks: Vec<f64>,
    pub key_counts: Map<String, Value>,
}

/// `LiveStats`, already in the JSON shape the UI reads.
pub type LiveStats = Value;

#[derive(Debug)]
pub struct MetricsEngine {
    actions: RollingCounter,
    effective: RollingCounter,
    clicks: RollingCounter,
    last_input: Option<(String, f64)>,
    down_keys: std::collections::HashSet<u32>,
    count_modifiers: bool,

    recording: bool,
    source: Option<Source>,
    start_t: f64,

    per_second_actions: Vec<f64>,
    per_second_clicks: Vec<f64>,
    key_counts: Map<String, Value>,
    click_counts: Clicks,
    total_actions: f64,
    total_effective: f64,
    total_keys: f64,
    total_clicks: f64,
    peak_apm60: f64,
    peak_eapm60: f64,
    peak_apm10: f64,
    peak_cps1: f64,
    peak_cps5: f64,
}

impl Default for MetricsEngine {
    fn default() -> Self {
        Self::new(false)
    }
}

impl MetricsEngine {
    pub fn new(count_modifiers: bool) -> Self {
        Self {
            actions: RollingCounter::new(60_000.0),
            effective: RollingCounter::new(60_000.0),
            clicks: RollingCounter::new(60_000.0),
            last_input: None,
            down_keys: Default::default(),
            count_modifiers,
            recording: false,
            source: None,
            start_t: 0.0,
            per_second_actions: Vec::new(),
            per_second_clicks: Vec::new(),
            key_counts: Map::new(),
            click_counts: Clicks::default(),
            total_actions: 0.0,
            total_effective: 0.0,
            total_keys: 0.0,
            total_clicks: 0.0,
            peak_apm60: 0.0,
            peak_eapm60: 0.0,
            peak_apm10: 0.0,
            peak_cps1: 0.0,
            peak_cps5: 0.0,
        }
    }

    pub fn set_count_modifiers(&mut self, on: bool) {
        self.count_modifiers = on;
    }

    /// Returns whether the press counted as an action.
    pub fn key_down(&mut self, code: u32, t: f64) -> bool {
        if !self.down_keys.insert(code) {
            return false; // auto-repeat
        }
        if !self.count_modifiers && is_modifier(code) {
            return false;
        }
        self.push_action(t, false, format!("k{code}"));
        if self.recording {
            let label = key_label(code);
            let n = self.key_counts.get(&label).and_then(Value::as_f64).unwrap_or(0.0) + 1.0;
            self.key_counts.insert(label, num(n));
            self.total_keys += 1.0;
        }
        true
    }

    pub fn key_up(&mut self, code: u32) {
        self.down_keys.remove(&code);
    }

    pub fn mouse_down(&mut self, button: u32, t: f64) {
        self.push_action(t, true, format!("m{button}"));
        if self.recording {
            self.click_counts.add(mouse_button(button));
            self.total_clicks += 1.0;
            let cps1 = f64::from(self.clicks.count(t, 1_000.0));
            if cps1 > self.peak_cps1 {
                self.peak_cps1 = cps1;
            }
        }
    }

    /// Forget held keys (focus change, hook stopped).
    pub fn release_all_keys(&mut self) {
        self.down_keys.clear();
    }

    pub fn start_session(&mut self, t: f64, source: Source) {
        self.recording = true;
        self.source = Some(source);
        self.start_t = t;
        self.per_second_actions.clear();
        self.per_second_clicks.clear();
        self.key_counts = Map::new();
        self.click_counts = Clicks::default();
        self.total_actions = 0.0;
        self.total_effective = 0.0;
        self.total_keys = 0.0;
        self.total_clicks = 0.0;
        self.peak_apm60 = 0.0;
        self.peak_eapm60 = 0.0;
        self.peak_apm10 = 0.0;
        self.peak_cps1 = 0.0;
        self.peak_cps5 = 0.0;
    }

    pub fn stop_session(&mut self, t: f64) -> SessionResult {
        self.tick(t);
        let duration_sec = ((t - self.start_t) / 1000.0).max(0.0);
        // The end may have been moved back (last successful poll when the API dropped): trim what is past it
        let len = duration_sec.ceil().max(0.0) as usize;
        if len > 0 {
            self.ensure_buckets(len - 1);
        }
        self.per_second_actions.truncate(len);
        self.per_second_clicks.truncate(len);
        let per_min = |total: f64| if duration_sec > 0.0 { total / duration_sec * 60.0 } else { 0.0 };
        let result = SessionResult {
            started_at: self.start_t,
            ended_at: t,
            duration_sec: round1(duration_sec),
            totals: json!({
                "actions": num(self.total_actions),
                "keys": num(self.total_keys),
                "clicks": num(self.total_clicks),
                "effective": num(self.total_effective)
            }),
            clicks: self.click_counts,
            apm: json!({
                "avg": num(round1(per_min(self.total_actions))),
                "peak60": num(self.peak_apm60),
                "peak10": num(self.peak_apm10),
                "effAvg": num(round1(per_min(self.total_effective))),
                "effPeak60": num(self.peak_eapm60)
            }),
            cps: json!({
                "avg": num(round2(if duration_sec > 0.0 { self.total_clicks / duration_sec } else { 0.0 })),
                "peak1": num(self.peak_cps1),
                "peak5": num(round2(self.peak_cps5))
            }),
            per_second_actions: self.per_second_actions.clone(),
            per_second_clicks: self.per_second_clicks.clone(),
            key_counts: self.key_counts.clone(),
        };
        self.recording = false;
        self.source = None;
        result
    }

    /// Called periodically (every 250 ms): updates peaks and returns live stats.
    pub fn tick(&mut self, now: f64) -> LiveStats {
        let apm60 = f64::from(self.actions.count(now, 60_000.0));
        let eapm60 = f64::from(self.effective.count(now, 60_000.0));
        let apm10 = f64::from(self.actions.count(now, 10_000.0)) * 6.0;
        let cps1 = f64::from(self.clicks.count(now, 1_000.0));
        let cps5 = f64::from(self.clicks.count(now, 5_000.0)) / 5.0;
        let (mut elapsed_sec, mut apm_avg, mut eapm_avg, mut cps_avg) = (0.0, 0.0, 0.0, 0.0);
        if self.recording {
            elapsed_sec = ((now - self.start_t) / 1000.0).max(0.0);
            // In the first minute short windows would inflate the average: count at least one minute
            let minutes = elapsed_sec.max(1.0) / 60.0;
            apm_avg = self.total_actions / minutes;
            eapm_avg = self.total_effective / minutes;
            cps_avg = self.total_clicks / elapsed_sec.max(1.0);
            self.peak_apm60 = self.peak_apm60.max(apm60);
            self.peak_eapm60 = self.peak_eapm60.max(eapm60);
            self.peak_apm10 = self.peak_apm10.max(apm10);
            self.peak_cps1 = self.peak_cps1.max(cps1);
            self.peak_cps5 = self.peak_cps5.max(cps5);
        }
        json!({
            "recording": self.recording,
            "recordingSource": self.source.map(Source::as_str),
            "elapsedSec": num(elapsed_sec.floor()),
            "apm10": num(apm10),
            "apm60": num(apm60),
            "eapm60": num(eapm60),
            "eapmAvg": num(round1(eapm_avg)),
            "apmAvg": num(round1(apm_avg)),
            "apmPeak60": num(self.peak_apm60),
            "apmPeak10": num(self.peak_apm10),
            "cps1": num(cps1),
            "cps5": num(round2(cps5)),
            "cpsAvg": num(round2(cps_avg)),
            "cpsPeak1": num(self.peak_cps1),
            "cpsPeak5": num(round2(self.peak_cps5)),
            "totalActions": num(self.total_actions),
            "totalKeys": num(self.total_keys),
            "totalClicks": num(self.total_clicks),
            "clicks": self.click_counts.to_json()
        })
    }

    fn push_action(&mut self, t: f64, is_click: bool, id: String) {
        self.actions.push(t);
        if is_click {
            self.clicks.push(t);
        }
        let repeated = matches!(&self.last_input, Some((last, lt)) if *last == id && t - lt < EAPM_REPEAT_MS);
        self.last_input = Some((id, t));
        if !repeated {
            self.effective.push(t);
        }
        if !self.recording {
            return;
        }
        self.total_actions += 1.0;
        if !repeated {
            self.total_effective += 1.0;
        }
        let idx = ((t - self.start_t) / 1000.0).floor().max(0.0) as usize;
        self.ensure_buckets(idx);
        self.per_second_actions[idx] += 1.0;
        if is_click {
            self.per_second_clicks[idx] += 1.0;
        }
    }

    fn ensure_buckets(&mut self, idx: usize) {
        while self.per_second_actions.len() <= idx {
            self.per_second_actions.push(0.0);
            self.per_second_clicks.push(0.0);
        }
    }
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

/// `toMatchRecord`: the stored record, field for field and in the same order as the TypeScript object.
pub fn to_match_record(r: &SessionResult, source: Source, game: Option<&Value>, app_version: &str, game_time_at_start: Option<f64>) -> Value {
    let started = iso_from_ms(r.started_at);
    let id = format!("{}-{}", started.replace([':', '.'], "-"), source.as_str());
    let game_v = game.cloned().unwrap_or(Value::Null);
    let mut rec = Map::new();
    rec.insert("id".into(), Value::String(id));
    rec.insert("startedAt".into(), Value::String(started));
    rec.insert("endedAt".into(), Value::String(iso_from_ms(r.ended_at)));
    rec.insert("durationSec".into(), num(r.duration_sec));
    rec.insert("source".into(), source.as_str().into());
    rec.insert("game".into(), game_v.clone());
    rec.insert("gameTimeAtStart".into(), game_time_at_start.map_or(Value::Null, num));
    rec.insert("totals".into(), r.totals.clone());
    rec.insert("clicks".into(), r.clicks.to_json());
    rec.insert("apm".into(), r.apm.clone());
    rec.insert("cps".into(), r.cps.clone());
    rec.insert("perSecondActions".into(), r.per_second_actions.iter().map(|&x| num(x)).collect());
    rec.insert("perSecondClicks".into(), r.per_second_clicks.iter().map(|&x| num(x)).collect());
    rec.insert("keyCounts".into(), Value::Object(js_key_order(&r.key_counts)));
    rec.insert("appVersion".into(), app_version.into());
    if truthy(game_v.get("result")) {
        rec.insert("resultSource".into(), "live-client".into());
    }
    Value::Object(rec)
}

/// `toSummary`: the index entry for a record.
pub fn to_summary(m: &Value) -> Value {
    let game = m.get("game").filter(|g| truthy(Some(g)));
    let field = |obj: Option<&Value>, k: &str| obj.and_then(|o| o.get(k)).cloned();
    let or_null = |v: Option<Value>| v.filter(|v| !v.is_null()).unwrap_or(Value::Null);
    let champion = field(game, "champion").filter(|c| truthy(Some(c))).unwrap_or(Value::Null);
    let kda = game.map_or(Value::Null, |g| {
        Value::String(format!(
            "{}/{}/{}",
            js_number_string(g.get("kills")),
            js_number_string(g.get("deaths")),
            js_number_string(g.get("assists"))
        ))
    });
    let apm = m.get("apm");
    let mut s = Map::new();
    s.insert("id".into(), or_null(field(Some(m), "id")));
    s.insert("startedAt".into(), or_null(field(Some(m), "startedAt")));
    s.insert("durationSec".into(), or_null(field(Some(m), "durationSec")));
    s.insert("source".into(), or_null(field(Some(m), "source")));
    s.insert("champion".into(), champion);
    s.insert("gameMode".into(), or_null(field(game, "gameMode")));
    s.insert("result".into(), or_null(field(game, "result")));
    s.insert("kda".into(), kda);
    s.insert("apmAvg".into(), or_null(field(apm, "avg")));
    s.insert("apmPeak60".into(), or_null(field(apm, "peak60")));
    s.insert("eapmAvg".into(), or_null(field(apm, "effAvg").filter(|v| !v.is_null()).or_else(|| field(apm, "avg"))));
    s.insert("cpsAvg".into(), or_null(field(m.get("cps"), "avg")));
    s.insert("cpsPeak1".into(), or_null(field(m.get("cps"), "peak1")));
    s.insert("totalActions".into(), or_null(field(m.get("totals"), "actions")));
    Value::Object(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rolling_counter_counts_the_window() {
        let mut c = RollingCounter::new(60_000.0);
        for t in [0.0, 500.0, 1_000.0, 1_500.0] {
            c.push(t);
        }
        assert_eq!(c.count(1_500.0, 1_000.0), 2);
        assert_eq!(c.count(61_000.0, 60_000.0), 1);
    }

    #[test]
    fn auto_repeat_and_modifiers_are_not_actions() {
        let mut e = MetricsEngine::new(false);
        assert!(e.key_down(16, 0.0));
        assert!(!e.key_down(16, 10.0));
        e.key_up(16);
        assert!(e.key_down(16, 20.0));
        assert!(!e.key_down(42, 30.0)); // Shift
    }
}

/// Replays `tests/fixtures/engine-parity.json` (written from the TypeScript engine by vitest).
#[cfg(test)]
mod parity {
    use super::*;

    const FIXTURE: &str = include_str!("../tests/fixtures/engine-parity.json");

    fn f(v: &Value, k: &str) -> f64 {
        v[k].as_f64().unwrap_or_else(|| panic!("missing number {k} in {v}"))
    }

    fn result_json(r: &SessionResult) -> Value {
        json!({
            "startedAt": num(r.started_at),
            "endedAt": num(r.ended_at),
            "durationSec": num(r.duration_sec),
            "totals": r.totals,
            "clicks": r.clicks.to_json(),
            "apm": r.apm,
            "cps": r.cps,
            "perSecondActions": r.per_second_actions.iter().map(|&x| num(x)).collect::<Vec<_>>(),
            "perSecondClicks": r.per_second_clicks.iter().map(|&x| num(x)).collect::<Vec<_>>(),
            "keyCounts": js_key_order(&r.key_counts)
        })
    }

    #[test]
    fn key_labels_match_typescript() {
        let fx: Value = serde_json::from_str(FIXTURE).unwrap();
        for (code, label) in fx["keyLabels"].as_object().unwrap() {
            let code: u32 = code.parse().unwrap();
            assert_eq!(key_label(code), label["label"].as_str().unwrap(), "label of {code}");
            assert_eq!(is_modifier(code), label["modifier"].as_bool().unwrap(), "modifier {code}");
        }
    }

    #[test]
    fn engine_matches_typescript() {
        let fx: Value = serde_json::from_str(FIXTURE).unwrap();
        for case in fx["cases"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut e = MetricsEngine::new(case["countModifiers"].as_bool().unwrap_or(false));
            let mut source = Source::Manual;
            let mut outputs = Vec::new();
            for op in case["ops"].as_array().unwrap() {
                match op["op"].as_str().unwrap() {
                    "key" => outputs.push(json!(e.key_down(f(op, "code") as u32, f(op, "t")))),
                    "keyup" => e.key_up(f(op, "code") as u32),
                    "mouse" => e.mouse_down(f(op, "button") as u32, f(op, "t")),
                    "release" => e.release_all_keys(),
                    "options" => e.set_count_modifiers(op["countModifiers"].as_bool().unwrap()),
                    "tick" => outputs.push(e.tick(f(op, "t"))),
                    "start" => {
                        source = if op["source"] == "auto" { Source::Auto } else { Source::Manual };
                        e.start_session(f(op, "t"), source);
                    }
                    "stop" => {
                        let r = e.stop_session(f(op, "t"));
                        let game = op.get("game").filter(|g| !g.is_null());
                        let gts = op.get("gameTimeAtStart").and_then(Value::as_f64);
                        let rec = to_match_record(&r, source, game, "0.0.0-parity", gts);
                        let summary = to_summary(&rec);
                        outputs.push(json!({ "result": result_json(&r), "record": rec, "summary": summary }));
                    }
                    other => panic!("unknown op {other}"),
                }
            }
            let expected = case["outputs"].as_array().unwrap();
            assert_eq!(outputs.len(), expected.len(), "{name}: output count");
            for (i, (got, want)) in outputs.iter().zip(expected).enumerate() {
                assert_eq!(got, want, "{name}: output {i}");
            }
            // Byte-level check of the stored form: same JSON text as JSON.stringify
            for (got, want) in outputs.iter().zip(expected) {
                if let Some(rec) = got.get("record") {
                    assert_eq!(serde_json::to_string(rec).unwrap(), serde_json::to_string(&want["record"]).unwrap(), "{name}: record text");
                }
            }
        }
    }

    #[test]
    fn summaries_of_stored_records_match_typescript() {
        let fx: Value = serde_json::from_str(FIXTURE).unwrap();
        for s in fx["summaries"].as_array().unwrap() {
            assert_eq!(to_summary(&s["record"]), s["summary"]);
        }
    }
}
