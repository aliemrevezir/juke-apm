//! Read side of the Electron build's storage (`src/main/storage/store.ts`):
//! `<data>/matches/<id>.json` (full record), `<data>/matches/index.json` (summaries), `<data>/settings.json`.
//!
//! Phase 2 only reads. Records and summaries are passed through as JSON, so every field the Electron build
//! writes reaches the UI unchanged. Writing, and rebuilding a broken index (which needs the `toSummary`
//! twin), come in phases 3 and 4.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::log::log;

pub struct MatchStore {
    dir: PathBuf,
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
    pub fn new(data: &Path) -> Self {
        Self { dir: data.join("matches") }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Summaries, newest first (by `startedAt`).
    pub fn list(&self) -> Vec<Value> {
        let index_path = self.dir.join("index.json");
        let mut index = match std::fs::read_to_string(&index_path) {
            Ok(text) => match serde_json::from_str::<Vec<Value>>(&text) {
                Ok(v) => v,
                Err(e) => {
                    log(format!("store: index unreadable, list is empty until the index is rebuilt: {e}"));
                    return Vec::new();
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
            Err(e) => {
                log(format!("store: index unreadable: {e}"));
                return Vec::new();
            }
        };
        let files = self.record_file_count();
        if files != index.len() {
            log(format!("store: index has {} entries but {files} record files (rebuild needs phase 3)", index.len()));
        }
        index.sort_by(|a, b| started_at(b).cmp(started_at(a)));
        index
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

    fn record_file_count(&self) -> usize {
        std::fs::read_dir(&self.dir)
            .map(|it| {
                it.filter_map(Result::ok)
                    .filter(|e| {
                        let name = e.file_name();
                        let name = name.to_string_lossy();
                        name.ends_with(".json") && name != "index.json"
                    })
                    .count()
            })
            .unwrap_or(0)
    }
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

        let store = MatchStore::new(tmp.path());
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

        let t = MatchStore::new(tmp.path()).key_totals();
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
        let store = MatchStore::new(&tmp.path().join("nothing-here"));
        assert!(store.list().is_empty());
        assert_eq!(store.key_totals().games, 0);
        assert!(!tmp.path().join("nothing-here").exists(), "reading never creates folders");
    }

    #[test]
    fn broken_index_gives_an_empty_list() {
        let tmp = tempfile::tempdir().unwrap();
        let m = tmp.path().join("matches");
        std::fs::create_dir_all(&m).unwrap();
        std::fs::write(m.join("index.json"), "{not json").unwrap();
        assert!(MatchStore::new(tmp.path()).list().is_empty());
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
