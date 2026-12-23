//! Anonymous usage statistics (PostHog, EU server). Twin of `src/main/analytics.ts`.
//!
//! - The id is a random UUID made on the first start (`<data>/analytics-id`). No account names, no key data.
//! - Nothing is sent when the setting is off, and nothing at all from a development or test build.
//! - A network error never reaches the user: the event is dropped and the log gets a line.

use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::jsfmt::{iso_from_ms, now_ms};
use crate::log::log;
use crate::online;

const CAPTURE_URL: &str = "https://eu.i.posthog.com/i/v0/e/";
/// Project key: made to be part of clients, can only write events. Not a secret.
const PROJECT_KEY: &str = "phc_xyBSXXa7tuwmkwAhNStohCVxEEiVh4ty2sjQQi6bvzvi";
const TIMEOUT: Duration = Duration::from_secs(5);
/// How long quitting waits for events that are still being sent
pub const FLUSH_TIMEOUT: Duration = Duration::from_secs(2);

type Enabled = Box<dyn Fn() -> bool + Send + Sync>;
type Post = Arc<dyn Fn(&str) -> Result<u16, String> + Send + Sync>;

pub struct Analytics {
    distinct_id: String,
    enabled: Enabled,
    /// Added to every event: version, platform…
    base: Map<String, Value>,
    post: Post,
    /// Number of events being sent
    pending: Arc<(Mutex<usize>, Condvar)>,
}

impl Analytics {
    /// For development and test builds: sends nothing and leaves no files.
    pub fn off() -> Self {
        Self::new(String::new(), Box::new(|| false), json!({}), Arc::new(|_| Err("off".into())))
    }

    /// The released app: reads the id, reports the start and, after an update, the change of version.
    pub fn start(data: &Path, version: &str, platform: &str, arch: &str, enabled: Enabled) -> Self {
        let post = |body: &str| online::post_json(CAPTURE_URL, body, TIMEOUT);
        Self::start_with(data, version, platform, arch, enabled, Arc::new(post))
    }

    fn start_with(data: &Path, version: &str, platform: &str, arch: &str, enabled: Enabled, post: Post) -> Self {
        // `runtime` tells the Tauri builds from the Electron ones, which do not have it
        let base = json!({ "app_version": version, "platform": platform, "arch": arch, "packaged": true, "runtime": "tauri" });
        let analytics = Self::new(load_or_create_distinct_id(data), enabled, base, post);
        let (previous, changed) = record_app_version(data, version);
        analytics.capture(
            "app_opened",
            json!({
                "$set": { "app_version": version, "platform": platform, "arch": arch, "runtime": "tauri" },
                "$set_once": { "first_seen_version": previous.as_deref().unwrap_or(version) }
            }),
        );
        if changed {
            log(format!("version changed from={} to={version}", previous.as_deref().unwrap_or_default()));
            analytics.capture("app_updated", json!({ "from_version": previous, "to_version": version }));
        }
        analytics
    }

    fn new(distinct_id: String, enabled: Enabled, base: Value, post: Post) -> Self {
        let base = base.as_object().cloned().unwrap_or_default();
        Self { distinct_id, enabled, base, post, pending: Arc::default() }
    }

    /// Sends the event in the background, if the user allows it.
    pub fn capture(&self, event: &str, props: Value) {
        if !(self.enabled)() {
            return;
        }
        let mut properties = self.base.clone();
        properties.extend(props.as_object().cloned().unwrap_or_default());
        properties.insert("$lib".into(), json!("juke-apm-desktop"));
        let body = json!({
            "api_key": PROJECT_KEY,
            "event": event,
            "distinct_id": self.distinct_id,
            "timestamp": iso_from_ms(now_ms()),
            "properties": properties
        })
        .to_string();
        let (post, pending) = (self.post.clone(), self.pending.clone());
        *pending.0.lock().unwrap() += 1;
        let done = |pending: &(Mutex<usize>, Condvar)| {
            *pending.0.lock().unwrap() -= 1;
            pending.1.notify_all();
        };
        let in_thread = pending.clone();
        let spawned = std::thread::Builder::new().name("analytics".into()).spawn(move || {
            match post(&body) {
                Ok(200..=299) => {}
                Ok(status) => log(format!("analytics: not accepted, HTTP {status}")),
                Err(e) => log(format!("analytics: not sent: {e}")),
            }
            done(&in_thread);
        });
        if spawned.is_err() {
            done(&pending);
        }
    }

    /// On quit: waits for the events that are on their way, but not longer than `timeout`.
    pub fn flush(&self, timeout: Duration) {
        let (count, changed) = &*self.pending;
        let _ = changed.wait_timeout_while(count.lock().unwrap(), timeout, |n| *n > 0);
    }
}

/// The stored anonymous id, or a new one. When it cannot be written it only lasts for this run.
fn load_or_create_distinct_id(data: &Path) -> String {
    let file = data.join("analytics-id");
    if let Ok(text) = std::fs::read_to_string(&file) {
        let id = text.trim();
        if id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return id.to_owned();
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    if let Err(e) = write(&file, &id) {
        log(format!("analytics: id not written: {e}"));
    }
    id
}

/// Remembers the version of this start in `<data>/last-version`. Returns the version before it, if known, and
/// whether it changed (an update or a step back).
fn record_app_version(data: &Path, current: &str) -> (Option<String>, bool) {
    let file = data.join("last-version");
    let previous = std::fs::read_to_string(&file).ok().map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
    if previous.as_deref() != Some(current) {
        if let Err(e) = write(&file, current) {
            log(format!("last-version not written: {e}"));
        }
    }
    let changed = previous.as_deref().is_some_and(|p| p != current);
    (previous, changed)
}

/// On the very first start the data folder does not exist yet.
fn write(file: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(file, text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    type Sent = Arc<Mutex<Vec<Value>>>;

    fn recorder() -> (Sent, Post) {
        let sent = Sent::default();
        let sink = sent.clone();
        let post = move |body: &str| {
            sink.lock().unwrap().push(serde_json::from_str(body).unwrap());
            Ok(200)
        };
        (sent, Arc::new(post))
    }

    // ── same cases as src/main/analytics.test.ts ──

    #[test]
    fn events_go_to_the_eu_server_with_the_anonymous_id_and_the_base_properties() {
        assert!(CAPTURE_URL.starts_with("https://eu.i.posthog.com/"));
        let (sent, post) = recorder();
        let a = Analytics::new("id-1".into(), Box::new(|| true), json!({ "app_version": "0.1.0", "platform": "darwin" }), post);
        a.capture("match_ended", json!({ "duration_sec": 1200 }));
        a.flush(FLUSH_TIMEOUT);
        let mut body = sent.lock().unwrap()[0].clone();
        let time = body["timestamp"].take();
        assert!(time.as_str().is_some_and(|t| t.ends_with('Z') && t.len() == 24), "{time}");
        assert_eq!(
            body,
            json!({
                "api_key": PROJECT_KEY,
                "event": "match_ended",
                "distinct_id": "id-1",
                "timestamp": null,
                "properties": { "app_version": "0.1.0", "platform": "darwin", "duration_sec": 1200, "$lib": "juke-apm-desktop" }
            })
        );
    }

    #[test]
    fn nothing_is_sent_while_it_is_off() {
        let (sent, post) = recorder();
        let a = Analytics::new("id-1".into(), Box::new(|| false), json!({}), post);
        a.capture("app_opened", json!({}));
        a.flush(FLUSH_TIMEOUT);
        assert!(sent.lock().unwrap().is_empty());
    }

    #[test]
    fn a_network_error_is_swallowed() {
        let a = Analytics::new("id-1".into(), Box::new(|| true), json!({}), Arc::new(|_| Err("offline".into())));
        a.capture("app_opened", json!({}));
        a.flush(FLUSH_TIMEOUT);
        assert_eq!(*a.pending.0.lock().unwrap(), 0);
    }

    #[test]
    fn the_id_is_made_once_and_then_reused() {
        let tmp = tempfile::tempdir().unwrap();
        let id = load_or_create_distinct_id(tmp.path());
        assert_eq!(id.len(), 36);
        assert_eq!(load_or_create_distinct_id(tmp.path()), id);
        assert_eq!(std::fs::read_to_string(tmp.path().join("analytics-id")).unwrap(), id);
    }

    #[test]
    fn a_broken_id_file_is_replaced() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("analytics-id"), "broken").unwrap();
        assert_eq!(load_or_create_distinct_id(tmp.path()).len(), 36);
    }

    #[test]
    fn the_first_start_has_no_previous_version_and_later_changes_are_reported() {
        let tmp = tempfile::tempdir().unwrap();
        let record = |v: &str| record_app_version(tmp.path(), v);
        assert_eq!(record("0.1.1"), (None, false));
        assert_eq!(record("0.1.1"), (Some("0.1.1".into()), false));
        assert_eq!(record("0.2.0"), (Some("0.1.1".into()), true));
        assert_eq!(std::fs::read_to_string(tmp.path().join("last-version")).unwrap(), "0.2.0");
        assert_eq!(record("0.2.0"), (Some("0.2.0".into()), false));
    }

    // ── the start of the app ──

    #[test]
    fn a_start_reports_the_runtime_and_an_update_from_the_electron_build() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("last-version"), "0.2.0").unwrap();
        let (sent, post) = recorder();
        let a = Analytics::start_with(tmp.path(), "0.3.0", "darwin", "arm64", Box::new(|| true), post);
        a.flush(FLUSH_TIMEOUT);
        let sent = sent.lock().unwrap();
        let find = |name: &str| &sent.iter().find(|e| e["event"] == name).unwrap()["properties"];
        assert_eq!(find("app_opened")["runtime"], "tauri");
        assert_eq!(find("app_opened")["$set_once"]["first_seen_version"], "0.2.0");
        assert_eq!(find("app_updated")["from_version"], "0.2.0");
        assert_eq!(find("app_updated")["to_version"], "0.3.0");
        assert_eq!(sent.len(), 2);
    }

    #[test]
    fn flush_does_not_wait_longer_than_asked() {
        let slow = |_: &str| {
            std::thread::sleep(Duration::from_secs(3));
            Ok(200)
        };
        let a = Analytics::new("id-1".into(), Box::new(|| true), json!({}), Arc::new(slow));
        a.capture("app_opened", json!({}));
        let start = Instant::now();
        a.flush(Duration::from_millis(50));
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
