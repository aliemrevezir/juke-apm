//! Twin of the Electron build's storage (`src/main/storage/store.ts`):
//! `<data>/matches/<id>.json` (full record), `<data>/matches/index.json` (summaries), `<data>/settings.json`.
//!
//! Records and summaries are kept as JSON values, so every field the Electron build writes survives a round
//! trip, and new files are written in the same compact `JSON.stringify` form with an atomic tmp + rename.
//! Settings are still read-only here (phase 4).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::engine::to_summary;
use crate::log::log;

pub struct MatchStore {
    dir: PathBuf,
    index: Vec<Value>,
}

/// Sum of key presses and clicks over every stored match (`matches:keyTotals`).
#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeyTotals {
    pub key_counts: BTreeMap<String, f64>,
    pub clicks: ClickCounts,
    pub games: u32,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct ClickCounts {
    pub left: f64,
    pub right: f64,
    pub middle: f64,
    pub other: f64,
}

/// Same rule as the TypeScript store: `/^[\w-]+$/`.
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl MatchStore {
    /// Loads the index; rebuilds it from the record files when it is missing, broken or out of step,
    /// as `MatchStore.load()` does.
    pub fn open(data: &Path) -> Self {
        let mut store = Self { dir: data.join("matches"), index: Vec::new() };
        store.load();
        store
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Summaries, newest first (by `startedAt`).
    pub fn list(&self) -> Vec<Value> {
        let mut out = self.index.clone();
        out.sort_by(|a, b| started_at(b).cmp(started_at(a)));
        out
    }

    pub fn get(&self, id: &str) -> Option<Value> {
        if !is_valid_id(id) {
            return None;
        }
        let path = self.dir.join(format!("{id}.json"));
        let text = std::fs::read_to_string(&path).ok()?;
        match serde_json::from_str(&text) {
            Ok(v) => Some(v),
            Err(e) => {
                log(format!("store: record unreadable {id}: {e}"));
                None
            }
        }
    }

    /// Writes the record and updates the index. Returns the summary.
    pub fn save(&mut self, rec: &Value) -> std::io::Result<Value> {
        let id = rec.get("id").and_then(Value::as_str).filter(|id| is_valid_id(id)).ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "record has no valid id")
        })?;
        std::fs::create_dir_all(&self.dir)?;
        write_atomic(&self.dir.join(format!("{id}.json")), &serde_json::to_string(rec)?)?;
        let summary = to_summary(rec);
        self.index.retain(|s| s.get("id").and_then(Value::as_str) != Some(id));
        self.index.push(summary.clone());
        self.write_index()?;
        log(format!("store: saved {id}"));
        Ok(summary)
    }

    pub fn key_totals(&self) -> KeyTotals {
        let mut totals = KeyTotals::default();
        for summary in self.list() {
            let Some(id) = summary.get("id").and_then(Value::as_str) else { continue };
            let Some(rec) = self.get(id) else { continue };
            totals.games += 1;
            if let Some(keys) = rec.get("keyCounts").and_then(Value::as_object) {
                for (k, v) in keys {
                    *totals.key_counts.entry(k.clone()).or_default() += v.as_f64().unwrap_or(0.0);
                }
            }
            let click = |name: &str| rec.get("clicks").and_then(|c| c.get(name)).and_then(Value::as_f64).unwrap_or(0.0);
            totals.clicks.left += click("left");
            totals.clicks.right += click("right");
            totals.clicks.middle += click("middle");
            totals.clicks.other += click("other");
        }
        totals
    }

    fn load(&mut self) {
        let index_path = self.dir.join("index.json");
        if !self.dir.is_dir() {
            return; // nothing recorded yet; the folder is created on the first save
        }
        match std::fs::read_to_string(&index_path) {
            Ok(text) => match serde_json::from_str::<Vec<Value>>(&text) {
                Ok(index) => {
                    let files = self.record_files().len();
                    self.index = index;
                    if files != self.index.len() {
                        log(format!("store: index has {} entries but {files} record files, rebuilding", self.index.len()));
                        self.rebuild_index();
                    }
                }
                Err(e) => {
                    log(format!("store: index unreadable, rebuilding: {e}"));
                    self.rebuild_index();
                }
            },
            Err(_) => self.rebuild_index(),
        }
    }

    fn rebuild_index(&mut self) {
        let mut out = Vec::new();
        for path in self.record_files() {
            match std::fs::read_to_string(&path).map_err(|e| e.to_string()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|e| e.to_string())) {
                Ok(rec) => out.push(to_summary(&rec)),
                Err(e) => log(format!("store: skipped while rebuilding the index {}: {e}", path.display())),
            }
        }
        self.index = out;
        if let Err(e) = self.write_index() {
            log(format!("store: could not write the rebuilt index: {e}"));
        }
    }

    fn write_index(&self) -> std::io::Result<()> {
        write_atomic(&self.dir.join("index.json"), &serde_json::to_string(&self.index)?)
    }

    fn record_files(&self) -> Vec<PathBuf> {
        let mut files: Vec<PathBuf> = std::fs::read_dir(&self.dir)
            .map(|it| {
                it.filter_map(Result::ok)
                    .map(|e| e.path())
                    .filter(|p| {
                        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                        name.ends_with(".json") && name != "index.json"
                    })
                    .collect()
            })
            .unwrap_or_default();
        files.sort();
        files
    }
}

/// `writeAtomic`: write `<path>.tmp`, then rename over the target.
fn write_atomic(path: &Path, data: &str) -> std::io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path)
}

fn started_at(v: &Value) -> &str {
    v.get("startedAt").and_then(Value::as_str).unwrap_or("")
}

/// `DEFAULT_SETTINGS` from `src/shared/types.ts`.
pub fn default_settings() -> Map<String, Value> {
    let Value::Object(map) = serde_json::json!({
        "language": "en",
        "autoRecord": true,
        "listenAlways": true,
        "countModifiers": false,
        "minSessionSec": 60,
        "keepRunningInTray": true,
        "launchAtLogin": false,
        "focusFilter": true,
        "overlay": true,
        "analytics": true
    }) else {
        unreachable!()
    };
    map
}

/// `{ ...DEFAULT_SETTINGS, ...settings.json }`, as the Electron `SettingsStore` loads it.
pub fn load_settings(data: &Path) -> Map<String, Value> {
    let mut settings = default_settings();
    let path = data.join("settings.json");
    match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Map<String, Value>>(&text) {
            Ok(saved) => settings.extend(saved),
            Err(e) => log(format!("settings unreadable, using defaults: {e}")),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => log(format!("settings unreadable, using defaults: {e}")),
    }
    settings
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn write(dir: &Path, name: &str, v: &Value) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(name), serde_json::to_string(v).unwrap()).unwrap();
    }

    fn record(id: &str, started: &str, keys: Value, left: u32) -> Value {
        json!({ "id": id, "startedAt": started, "keyCounts": keys, "clicks": { "left": left, "right": 2, "middle": 0, "other": 0 }, "extra": [1, 2] })
    }

    #[test]
    fn validates_ids_like_the_typescript_store() {
        assert!(is_valid_id("2026-12-19T10-00-00-abc_1"));
        assert!(!is_valid_id(""));
        assert!(!is_valid_id("../settings"));
        assert!(!is_valid_id("a.b"));
        assert!(!is_valid_id("a/b"));
    }

    #[test]
    fn lists_newest_first_and_reads_records_unchanged() {
        let tmp = tempfile::tempdir().unwrap();
        let m = tmp.path().join("matches");
        let a = record("a", "2026-12-01T10:00:00.000Z", json!({ "Q": 3 }), 1);
        let b = record("b", "2026-12-02T10:00:00.000Z", json!({ "Q": 1, "W": 5 }), 4);
        write(&m, "a.json", &a);
        write(&m, "b.json", &b);
        write(&m, "index.json", &json!([{ "id": "a", "startedAt": "2026-12-01T10:00:00.000Z" }, { "id": "b", "startedAt": "2026-12-02T10:00:00.000Z" }]));

        let store = MatchStore::open(tmp.path());
        let ids: Vec<_> = store.list().iter().map(|s| s["id"].as_str().unwrap().to_owned()).collect();
        assert_eq!(ids, ["b", "a"]);
        assert_eq!(store.get("a"), Some(a));
        assert_eq!(store.get("missing"), None);
        assert_eq!(store.get("../a"), None);
    }

    #[test]
    fn sums_key_totals_over_all_matches() {
        let tmp = tempfile::tempdir().unwrap();
        let m = tmp.path().join("matches");
        write(&m, "a.json", &record("a", "2026-12-01T10:00:00.000Z", json!({ "Q": 3 }), 1));
        write(&m, "b.json", &record("b", "2026-12-02T10:00:00.000Z", json!({ "Q": 1, "W": 5 }), 4));
        write(&m, "index.json", &json!([{ "id": "a", "startedAt": "1" }, { "id": "b", "startedAt": "2" }, { "id": "gone", "startedAt": "3" }]));

        let t = MatchStore::open(tmp.path()).key_totals();
        assert_eq!(t.games, 2);
        assert_eq!(t.key_counts.get("Q"), Some(&4.0));
        assert_eq!(t.key_counts.get("W"), Some(&5.0));
        assert_eq!(t.clicks, ClickCounts { left: 5.0, right: 4.0, middle: 0.0, other: 0.0 });
        let v = serde_json::to_value(&t).unwrap();
        assert!(v.get("keyCounts").is_some(), "camelCase field names, as the UI expects");
    }

    #[test]
    fn empty_or_missing_data_folder_gives_an_empty_list() {
        let tmp = tempfile::tempdir().unwrap();
        let store = MatchStore::open(&tmp.path().join("nothing-here"));
        assert!(store.list().is_empty());
        assert_eq!(store.key_totals().games, 0);
        assert!(!tmp.path().join("nothing-here").exists(), "opening an empty data folder creates nothing");
    }

    #[test]
    fn broken_or_stale_index_is_rebuilt_from_the_records() {
        let tmp = tempfile::tempdir().unwrap();
        let m = tmp.path().join("matches");
        write(&m, "a.json", &record("a", "2026-12-01T10:00:00.000Z", json!({ "Q": 3 }), 1));
        std::fs::write(m.join("index.json"), "{not json").unwrap();
        let ids: Vec<_> = MatchStore::open(tmp.path()).list().iter().map(|s| s["id"].clone()).collect();
        assert_eq!(ids, [json!("a")]);
        let written: Value = serde_json::from_str(&std::fs::read_to_string(m.join("index.json")).unwrap()).unwrap();
        assert_eq!(written[0]["id"], "a");

        // one record more than the index lists
        write(&m, "b.json", &record("b", "2026-12-02T10:00:00.000Z", json!({}), 0));
        assert_eq!(MatchStore::open(tmp.path()).list().len(), 2);
    }

    #[test]
    fn save_writes_the_record_and_the_index_atomically() {
        let tmp = tempfile::tempdir().unwrap();
        let mut store = MatchStore::open(tmp.path());
        let rec = record("2026-12-19T00-00-00-000Z-manual", "2026-12-19T00:00:00.000Z", json!({ "4": 1, "Q": 2 }), 3);
        let summary = store.save(&rec).unwrap();
        assert_eq!(summary["id"], "2026-12-19T00-00-00-000Z-manual");

        let m = tmp.path().join("matches");
        let text = std::fs::read_to_string(m.join("2026-12-19T00-00-00-000Z-manual.json")).unwrap();
        assert_eq!(text, serde_json::to_string(&rec).unwrap(), "compact JSON, like JSON.stringify");
        assert!(!m.join("index.json.tmp").exists());
        let reopened = MatchStore::open(tmp.path());
        assert_eq!(reopened.list(), vec![summary.clone()]);

        // saving the same id again replaces the index entry
        store.save(&rec).unwrap();
        assert_eq!(MatchStore::open(tmp.path()).list().len(), 1);
        assert!(store.save(&json!({ "id": "../x" })).is_err());
    }

    #[test]
    fn settings_merge_saved_values_over_defaults_and_keep_unknown_fields() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(load_settings(tmp.path()), default_settings());

        write(tmp.path(), "settings.json", &json!({ "language": "tr", "overlay": false, "futureField": 1 }));
        let s = load_settings(tmp.path());
        assert_eq!(s["language"], "tr");
        assert_eq!(s["overlay"], false);
        assert_eq!(s["autoRecord"], true);
        assert_eq!(s["futureField"], 1);
    }

    #[test]
    fn broken_settings_fall_back_to_defaults() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("settings.json"), "nope").unwrap();
        assert_eq!(load_settings(tmp.path()), default_settings());
    }
}
