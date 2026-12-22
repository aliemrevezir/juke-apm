//! Retries that fill in missing results. Twin of `src/main/lcu/resolver.ts`, without timers: the driver in
//! `game.rs` asks for due entries and passes the time in.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};

use super::lockfile::{lockfile_candidates, read_lockfile, LcuCredentials};
use super::result::{result_from_eog, result_from_history, time_of, ResolvedResult, EOG_FRESH_MS};
use crate::http::get_local;
use crate::log::log;
use crate::store::MatchStore;

const EOG_PATH: &str = "/lol-end-of-game/v1/eog-stats-block";
const HISTORY_PATH: &str = "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=9";

/// Waits between attempts (ms): end screen, stats screen, the client processing its history, the player
/// opening the client later.
const RETRY_DELAYS_MS: [f64; 6] = [10_000.0, 45_000.0, 120_000.0, 300_000.0, 900_000.0, 1_800_000.0];
/// How far back records without a result are picked up at start
const BACKFILL_MAX_AGE_MS: f64 = 7.0 * 24.0 * 60.0 * 60_000.0;

/// The game's client, replaced in tests.
pub trait LcuClient {
    /// `None` while the client is closed
    fn credentials(&self) -> Option<LcuCredentials>;
    /// The JSON body; null when the client answers without data (404 and the like)
    fn get(&self, creds: &LcuCredentials, path: &str) -> Result<Value, String>;
}

pub struct LocalClient;

impl LcuClient for LocalClient {
    fn credentials(&self) -> Option<LcuCredentials> {
        let paths = lockfile_candidates(std::env::consts::OS, |k| std::env::var(k).ok());
        read_lockfile(&paths, |p| std::fs::read_to_string(p))
    }

    fn get(&self, creds: &LcuCredentials, path: &str) -> Result<Value, String> {
        let token = base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", creds.password));
        let (status, body) = get_local(creds.scheme, creds.port, path, Some(&format!("Basic {token}")), Duration::from_secs(2))?;
        if !(200..300).contains(&status) || body.trim_ascii().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&body).map_err(|e| e.to_string())
    }
}

#[derive(Debug)]
struct Entry {
    attempt: usize,
    due: f64,
}

/// A result was written into a record.
#[derive(Debug, Clone, PartialEq)]
pub struct Resolved {
    pub summary: Value,
    pub result: &'static str,
}

#[derive(Default)]
pub struct ResultResolver {
    pending: Mutex<HashMap<String, Entry>>,
}

impl ResultResolver {
    /// Queues a record. One that is already queued keeps its place.
    pub fn schedule(&self, id: &str, due: f64) {
        self.pending.lock().unwrap().entry(id.to_owned()).or_insert(Entry { attempt: 0, due });
    }

    /// At start: queues the last 7 days' match records without a result.
    pub fn backfill(&self, store: &Mutex<MatchStore>, now: f64) -> usize {
        let store = store.lock().unwrap();
        let mut n = 0;
        for s in store.list() {
            let no_champion = s["champion"].as_str().is_none_or(str::is_empty);
            if !s["result"].is_null() || no_champion || now - time_of(&s, "startedAt") > BACKFILL_MAX_AGE_MS {
                continue;
            }
            let Some(id) = s["id"].as_str() else { continue };
            if store.get(id).is_some_and(|rec| needs_result(&rec)) {
                self.schedule(id, now + 5_000.0 + n as f64 * 2_000.0);
                n += 1;
            }
        }
        if n > 0 {
            log(format!("lcu: queued {n} records without a result"));
        }
        n
    }

    /// Ids whose next attempt is due, oldest first.
    pub fn due(&self, now: f64) -> Vec<String> {
        let pending = self.pending.lock().unwrap();
        let mut due: Vec<_> = pending.iter().filter(|(_, e)| e.due <= now).collect();
        due.sort_by(|a, b| a.1.due.total_cmp(&b.1.due));
        due.into_iter().map(|(id, _)| id.clone()).collect()
    }

    /// One attempt. Slow (two requests): neither the store nor the queue is locked while waiting.
    pub fn attempt(&self, id: &str, now: f64, store: &Mutex<MatchStore>, client: &dyn LcuClient) -> Option<Resolved> {
        let Some(rec) = store.lock().unwrap().get(id).filter(needs_result) else {
            self.forget(id);
            return None;
        };
        match look_up(&rec, now, client) {
            Ok(found) => {
                self.forget(id);
                write_result(id, found, store)
            }
            Err(why) => {
                self.retry(id, now, &why);
                None
            }
        }
    }

    fn forget(&self, id: &str) {
        self.pending.lock().unwrap().remove(id);
    }

    fn retry(&self, id: &str, now: f64, why: &str) {
        let mut pending = self.pending.lock().unwrap();
        let Some(entry) = pending.get_mut(id) else { return };
        let Some(delay) = RETRY_DELAYS_MS.get(entry.attempt) else {
            pending.remove(id);
            log(format!("lcu: no result found, giving up id={id} why={why}"));
            return;
        };
        entry.attempt += 1;
        entry.due = now + delay;
        log(format!("lcu: no result yet id={id} why={why} retryInSec={} attempt={}", delay / 1000.0, entry.attempt));
    }
}

fn needs_result(rec: &Value) -> bool {
    rec["game"].is_object() && rec["game"]["result"].as_str().is_none_or(str::is_empty)
}

fn look_up(rec: &Value, now: f64, client: &dyn LcuClient) -> Result<ResolvedResult, String> {
    let creds = client.credentials().ok_or("the client is closed")?;
    if now - time_of(rec, "endedAt") <= EOG_FRESH_MS {
        if let Some(found) = result_from_eog(&client.get(&creds, EOG_PATH)?, rec, now) {
            return Ok(found);
        }
    }
    result_from_history(&client.get(&creds, HISTORY_PATH)?, rec).ok_or_else(|| "no matching game".into())
}

fn write_result(id: &str, found: ResolvedResult, store: &Mutex<MatchStore>) -> Option<Resolved> {
    let mut store = store.lock().unwrap();
    // Read again: the user may have deleted the match during the requests, and saving would bring it back
    let mut rec = store.get(id)?;
    rec["game"]["result"] = json!(found.result);
    rec["resultSource"] = json!(found.source);
    rec["lcuGameId"] = found.game_id;
    match store.save(&rec) {
        Ok(summary) => {
            log(format!("lcu: result filled in id={id} result={} source={}", found.result, found.source));
            Some(Resolved { summary, result: found.result })
        }
        Err(e) => {
            log(format!("lcu: result not written id={id} error={e}"));
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::Scheme;
    use crate::jsfmt::ms_from_iso;
    use std::cell::{Cell, RefCell};

    /// End of the recording
    fn t0() -> f64 {
        ms_from_iso("2026-11-04T00:11:16.027Z").unwrap()
    }

    fn make_rec(id: &str) -> Value {
        json!({
            "id": id,
            "startedAt": "2026-11-03T23:47:50.027Z",
            "endedAt": "2026-11-04T00:11:16.027Z",
            "durationSec": 1406,
            "source": "auto",
            "gameTimeAtStart": 12,
            "game": { "gameMode": "CLASSIC", "riotId": "A#1", "champion": "Kaisa", "team": "CHAOS", "kills": 2, "deaths": 9, "assists": 9, "result": null },
            "totals": { "actions": 10, "keys": 5, "clicks": 5, "effective": 10 },
            "clicks": { "left": 0, "right": 5, "middle": 0, "other": 0 },
            "apm": { "avg": 1, "peak60": 1, "peak10": 1, "effAvg": 1, "effPeak60": 1 },
            "cps": { "avg": 0, "peak1": 0, "peak5": 0 },
            "keyCounts": {},
            "appVersion": "0"
        })
    }

    struct Fake {
        open: Cell<bool>,
        eog: Result<Value, String>,
        history: Result<Value, String>,
        calls: RefCell<Vec<String>>,
        /// Runs during a request
        during: Box<dyn Fn()>,
    }

    impl Fake {
        fn new(eog: Result<Value, String>, history: Result<Value, String>) -> Self {
            Self { open: Cell::new(true), eog, history, calls: RefCell::default(), during: Box::new(|| {}) }
        }
    }

    impl LcuClient for Fake {
        fn credentials(&self) -> Option<LcuCredentials> {
            self.open.get().then(|| LcuCredentials { port: 5000, password: "pw".into(), scheme: Scheme::Https })
        }
        fn get(&self, _: &LcuCredentials, path: &str) -> Result<Value, String> {
            (self.during)();
            self.calls.borrow_mut().push(path.to_owned());
            if path == EOG_PATH { self.eog.clone() } else { self.history.clone() }
        }
    }

    fn store_with(recs: &[Value]) -> (tempfile::TempDir, Mutex<MatchStore>) {
        let tmp = tempfile::tempdir().unwrap();
        let mut store = MatchStore::open(tmp.path());
        for r in recs {
            store.save(r).unwrap();
        }
        (tmp, Mutex::new(store))
    }

    fn eog_lose() -> Value {
        json!({ "gameId": 7, "gameLength": 1425, "localPlayer": { "teamId": 200 }, "teams": [{ "teamId": 100, "isWinningTeam": true }, { "teamId": 200, "isWinningTeam": false }] })
    }

    fn history_win() -> Value {
        json!({ "games": { "games": [{ "gameId": 9, "gameCreation": t0() - 1_418_000.0 - 60_000.0, "gameDuration": 1430, "participants": [{ "teamId": 200, "stats": { "win": true } }] }] } })
    }

    fn run_due(r: &ResultResolver, now: f64, store: &Mutex<MatchStore>, client: &Fake) -> Vec<Resolved> {
        r.due(now).iter().filter_map(|id| r.attempt(id, now, store, client)).collect()
    }

    #[test]
    fn matching_end_of_game_block_writes_the_result_on_the_first_attempt() {
        let (_tmp, store) = store_with(&[make_rec("m1")]);
        let client = Fake::new(Ok(eog_lose()), Ok(Value::Null));
        let r = ResultResolver::default();
        r.schedule("m1", 0.0);
        let done = run_due(&r, t0() + 5_000.0, &store, &client);
        assert_eq!(*client.calls.borrow(), [EOG_PATH]);
        assert_eq!(done.len(), 1);
        assert_eq!((done[0].result, &done[0].summary["result"]), ("Lose", &json!("Lose")));
        let rec = store.lock().unwrap().get("m1").unwrap();
        assert_eq!((&rec["game"]["result"], &rec["resultSource"], &rec["lcuGameId"]), (&json!("Lose"), &json!("lcu-eog"), &json!(7)));
        assert!(r.due(f64::MAX).is_empty());
    }

    #[test]
    fn without_an_end_of_game_block_it_falls_back_to_the_history() {
        let (_tmp, store) = store_with(&[make_rec("m1")]);
        let client = Fake::new(Ok(Value::Null), Ok(history_win()));
        let r = ResultResolver::default();
        r.schedule("m1", 0.0);
        run_due(&r, t0() + 5_000.0, &store, &client);
        assert_eq!(*client.calls.borrow(), [EOG_PATH, HISTORY_PATH]);
        let mut expected = make_rec("m1");
        expected["game"]["result"] = json!("Win");
        expected["resultSource"] = json!("lcu-history");
        expected["lcuGameId"] = json!(9);
        assert_eq!(store.lock().unwrap().get("m1"), Some(expected), "every other field is kept");
    }

    #[test]
    fn a_closed_client_gets_no_requests_and_is_tried_again_later() {
        let (_tmp, store) = store_with(&[make_rec("m1")]);
        let client = Fake::new(Ok(Value::Null), Ok(history_win()));
        client.open.set(false);
        let r = ResultResolver::default();
        let mut now = t0() + 5_000.0;
        r.schedule("m1", now);
        run_due(&r, now, &store, &client);
        assert!(r.due(now + RETRY_DELAYS_MS[0] - 1.0).is_empty());
        now += RETRY_DELAYS_MS[0];
        run_due(&r, now, &store, &client);
        assert!(client.calls.borrow().is_empty());
        client.open.set(true);
        now += RETRY_DELAYS_MS[1];
        assert_eq!(run_due(&r, now, &store, &client).len(), 1);
    }

    #[test]
    fn after_15_minutes_only_the_history_is_asked() {
        let (_tmp, store) = store_with(&[make_rec("m1")]);
        let client = Fake::new(Ok(eog_lose()), Ok(history_win()));
        let r = ResultResolver::default();
        r.schedule("m1", 0.0);
        assert_eq!(run_due(&r, t0() + 20.0 * 60_000.0, &store, &client).len(), 1);
        assert_eq!(*client.calls.borrow(), [HISTORY_PATH]);
    }

    #[test]
    fn network_errors_do_not_stop_the_retries_until_they_run_out() {
        let (_tmp, store) = store_with(&[make_rec("m1")]);
        let client = Fake::new(Err("refused".into()), Err("refused".into()));
        let r = ResultResolver::default();
        let mut now = t0() + 5_000.0;
        r.schedule("m1", now);
        run_due(&r, now, &store, &client);
        for d in RETRY_DELAYS_MS {
            now += d;
            assert!(run_due(&r, now, &store, &client).is_empty());
        }
        assert_eq!(client.calls.borrow().len(), RETRY_DELAYS_MS.len() + 1);
        assert!(r.due(f64::MAX).is_empty(), "gave up");
    }

    #[test]
    fn records_with_a_result_or_without_a_game_are_left_alone_and_queued_once() {
        let mut done = make_rec("r");
        done["game"]["result"] = json!("Win");
        let mut manual = make_rec("man");
        manual["game"] = Value::Null;
        let (_tmp, store) = store_with(&[done, manual, make_rec("m1")]);
        let client = Fake::new(Ok(eog_lose()), Ok(Value::Null));
        let r = ResultResolver::default();
        for id in ["r", "man", "m1", "m1"] {
            r.schedule(id, 0.0);
        }
        run_due(&r, t0() + 5_000.0, &store, &client);
        assert_eq!(*client.calls.borrow(), [EOG_PATH]);
        assert!(r.due(f64::MAX).is_empty());
    }

    #[test]
    fn backfill_queues_only_the_last_7_days_of_matches_without_a_result() {
        let mut old = make_rec("old");
        old["startedAt"] = json!("2026-10-01T10:00:00.000Z");
        let mut done = make_rec("done");
        done["game"]["result"] = json!("Lose");
        let mut manual = make_rec("man");
        manual["game"] = Value::Null;
        let (_tmp, store) = store_with(&[old, done, manual, make_rec("m1")]);
        let r = ResultResolver::default();
        let now = t0() + 5_000.0;
        assert_eq!(r.backfill(&store, now), 1);
        assert!(r.due(now).is_empty(), "not right at start");
        assert_eq!(r.due(now + 10_000.0), ["m1"]);
    }

    #[test]
    fn a_match_deleted_during_the_request_stays_deleted() {
        let (_tmp, store) = store_with(&[make_rec("m1")]);
        let store = std::sync::Arc::new(store);
        let mut client = Fake::new(Ok(eog_lose()), Ok(Value::Null));
        let s = store.clone();
        client.during = Box::new(move || {
            s.lock().unwrap().remove("m1");
        });
        let r = ResultResolver::default();
        r.schedule("m1", 0.0);
        assert!(run_due(&r, t0(), &store, &client).is_empty());
        assert_eq!(store.lock().unwrap().get("m1"), None);
    }
}
