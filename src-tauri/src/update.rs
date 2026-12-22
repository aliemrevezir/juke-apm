//! Looks for a new version: reads the latest GitHub release and reports it. Twin of `src/main/update.ts` and
//! `src/shared/update.ts`. Downloads and installs nothing; the user opens the download in the browser.

use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::Url;

use crate::log::log;
use crate::online;

const LATEST_RELEASE_API: &str = "https://api.github.com/repos/aliemrevezir/juke-apm/releases/latest";
const RELEASES_PAGE: &str = "https://github.com/aliemrevezir/juke-apm/releases/latest";
const TRUSTED_PATH: &str = "/aliemrevezir/juke-apm/releases/";

/// GitHub allows 60 anonymous requests an hour per address, far more than this.
const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(15);
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_NOTES: usize = 280;

/// `ReleaseInfo` in `src/shared/update.ts`
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseInfo {
    /// "0.2.0", without the leading v
    pub version: String,
    /// The release page (notes)
    pub page_url: String,
    /// The installer for this platform, or the release page when there is none
    pub download_url: String,
    /// First paragraph of the notes, shortened
    pub notes: String,
    pub published_at: Option<String>,
}

/// `UpdateStatus` in `src/shared/update.ts`
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum UpdateStatus {
    Idle { current: String },
    Checking { current: String },
    UpToDate { current: String, checked_at: u64 },
    Available { current: String, checked_at: u64, latest: ReleaseInfo },
    Error { current: String, checked_at: u64, error: String },
}

// ── reading a release ──

/// "v1.2.3" and "1.2.3-beta.1" are both 1.2.3.
fn parse_version(v: &str) -> Option<[u64; 3]> {
    let v = v.trim();
    let mut parts = v.strip_prefix('v').unwrap_or(v).splitn(3, '.');
    let digits = |s: &str| s.chars().take_while(char::is_ascii_digit).collect::<String>();
    let whole = |s: &str| s.bytes().all(|b| b.is_ascii_digit()).then(|| s.parse().ok()).flatten();
    Some([whole(parts.next()?)?, whole(parts.next()?)?, digits(parts.next()?).parse().ok()?])
}

/// A version that cannot be read counts as the oldest.
fn is_newer(a: &str, b: &str) -> bool {
    parse_version(a) > parse_version(b)
}

/// Is this the installer for the platform? (`Juke-APM-mac-arm64.dmg`, `Juke-APM-Setup-win-x64.exe`)
fn asset_matches(name: &str, platform: &str, arch: &str) -> bool {
    let n = name.to_lowercase();
    let extension = match platform {
        "darwin" => ".dmg",
        "win32" => ".exe",
        _ => return false,
    };
    n.ends_with(extension) && (n.contains(arch) || !(n.contains("arm64") || n.contains("x64")))
}

/// Only release pages and files of this repository: these addresses are opened in the browser.
pub fn is_trusted_release_url(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("github.com") && u.path().starts_with(TRUSTED_PATH))
}

/// Without the list or quote marker a line starts with.
fn strip_marker(line: &str) -> &str {
    let l = line.trim_start();
    let digits = l.len() - l.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    let rest = if digits > 0 { l[digits..].strip_prefix('.') } else { l.strip_prefix(['-', '*', '+']) };
    let l = rest.filter(|r| r.starts_with(char::is_whitespace)).map_or(l, str::trim_start);
    l.strip_prefix('>').unwrap_or(l)
}

/// `[text](address)` becomes `text`.
fn strip_links(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(open) = rest.find('[') {
        out.push_str(&rest[..open]);
        rest = &rest[open..];
        let link = rest.find("](").filter(|&mid| mid > 1 && !rest[1..mid].contains(']'));
        match link.and_then(|mid| Some((mid, mid + rest[mid..].find(')')?))) {
            Some((mid, end)) => {
                out.push_str(&rest[1..mid]);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('[');
                rest = &rest[1..];
            }
        }
    }
    out + rest
}

/// The first plain paragraph of the notes: headings are skipped and Markdown marks removed.
fn first_paragraph(body: &str) -> String {
    let lines: Vec<&str> = body.lines().collect();
    let text = lines
        .split(|l| l.trim().is_empty())
        .map(|paragraph| {
            let plain: Vec<&str> = paragraph.iter().filter(|l| !l.trim_start().starts_with('#')).map(|l| strip_marker(l)).collect();
            let plain = plain.join(" ").replace("**", "").replace("__", "").replace('`', "");
            strip_links(&plain).split_whitespace().collect::<Vec<_>>().join(" ")
        })
        .find(|p| !p.is_empty())
        .unwrap_or_default();
    if text.chars().count() <= MAX_NOTES {
        return text;
    }
    let cut: String = text.chars().take(MAX_NOTES - 1).collect();
    format!("{}…", cut.trim_end())
}

/// Reads GitHub's answer. None for drafts, pre-releases and anything unexpected.
fn parse_release(r: &Value, platform: &str, arch: &str) -> Option<ReleaseInfo> {
    if r["draft"] == true || r["prerelease"] == true {
        return None;
    }
    let [major, minor, patch] = parse_version(r["tag_name"].as_str()?)?;
    let trusted = |v: &Value| v.as_str().filter(|u| is_trusted_release_url(u)).map(str::to_owned);
    let page_url = trusted(&r["html_url"]).unwrap_or_else(|| RELEASES_PAGE.to_owned());
    let download_url = r["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|a| a["name"].as_str().is_some_and(|n| asset_matches(n, platform, arch)))
        .find_map(|a| trusted(&a["browser_download_url"]))
        .unwrap_or_else(|| page_url.clone());
    Some(ReleaseInfo {
        version: format!("{major}.{minor}.{patch}"),
        page_url,
        download_url,
        notes: first_paragraph(r["body"].as_str().unwrap_or_default()),
        published_at: r["published_at"].as_str().map(str::to_owned),
    })
}

// ── checking ──

type Fetch = Box<dyn Fn() -> Result<(u16, Vec<u8>), String> + Send + Sync>;
type OnStatus = Box<dyn Fn(&UpdateStatus) + Send + Sync>;

pub struct UpdateChecker {
    current: String,
    platform: &'static str,
    arch: &'static str,
    fetch: Fetch,
    on_status: OnStatus,
    /// The latest status, and whether a check is running
    state: Mutex<(UpdateStatus, bool)>,
    finished: Condvar,
}

impl UpdateChecker {
    pub fn new(current: &str, platform: &'static str, arch: &'static str, on_status: OnStatus) -> Self {
        let fetch = || online::get(LATEST_RELEASE_API, "application/vnd.github+json", TIMEOUT);
        Self::with_fetch(current, platform, arch, Box::new(fetch), on_status)
    }

    fn with_fetch(current: &str, platform: &'static str, arch: &'static str, fetch: Fetch, on_status: OnStatus) -> Self {
        let idle = UpdateStatus::Idle { current: current.to_owned() };
        Self { current: current.to_owned(), platform, arch, fetch, on_status, state: Mutex::new((idle, false)), finished: Condvar::new() }
    }

    pub fn status(&self) -> UpdateStatus {
        self.state.lock().unwrap().0.clone()
    }

    /// The known new version, if there is one.
    pub fn available(&self) -> Option<ReleaseInfo> {
        match self.status() {
            UpdateStatus::Available { latest, .. } => Some(latest),
            _ => None,
        }
    }

    /// Checks shortly after the start and then every six hours.
    pub fn spawn(self: &Arc<Self>) {
        let checker = self.clone();
        let spawned = std::thread::Builder::new().name("update-check".into()).spawn(move || {
            std::thread::sleep(FIRST_CHECK_DELAY);
            loop {
                checker.check();
                std::thread::sleep(INTERVAL);
            }
        });
        if let Err(e) = spawned {
            log(format!("update check: no thread: {e}"));
        }
    }

    /// Blocking. A call during a running check waits for that one instead of sending a second request.
    pub fn check(&self) -> UpdateStatus {
        {
            let mut state = self.state.lock().unwrap();
            if state.1 {
                while state.1 {
                    state = self.finished.wait(state).unwrap();
                }
                return state.0.clone();
            }
            state.1 = true;
        }
        let status = self.run();
        self.state.lock().unwrap().1 = false;
        self.finished.notify_all();
        status
    }

    fn run(&self) -> UpdateStatus {
        let current = self.current.clone();
        let known = self.available();
        // A version that is already known stays visible during the next check
        if known.is_none() {
            self.set(UpdateStatus::Checking { current: current.clone() });
        }
        let latest = self.latest();
        let checked_at = crate::jsfmt::now_ms() as u64;
        match latest {
            Ok(latest) if is_newer(&latest.version, &current) => {
                if known.is_none_or(|k| k.version != latest.version) {
                    log(format!("update check: new version {} (this is {current})", latest.version));
                }
                self.set(UpdateStatus::Available { current, checked_at, latest })
            }
            Ok(_) => self.set(UpdateStatus::UpToDate { current, checked_at }),
            Err(error) => {
                log(format!("update check failed: {error}"));
                // A network error does not take back a version that is known to exist
                if known.is_some() {
                    return self.status();
                }
                self.set(UpdateStatus::Error { current, checked_at, error })
            }
        }
    }

    fn latest(&self) -> Result<ReleaseInfo, String> {
        let (status, body) = (self.fetch)()?;
        if !(200..300).contains(&status) {
            return Err(format!("HTTP {status}"));
        }
        let json: Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
        parse_release(&json, self.platform, self.arch).ok_or_else(|| "unexpected answer".to_owned())
    }

    fn set(&self, status: UpdateStatus) -> UpdateStatus {
        self.state.lock().unwrap().0 = status.clone();
        (self.on_status)(&status);
        status
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    const BASE: &str = "https://github.com/aliemrevezir/juke-apm/releases";

    // ── same cases as src/shared/update.test.ts ──

    fn release() -> Value {
        let asset = |name: &str| json!({ "name": name, "browser_download_url": format!("{BASE}/download/v0.2.0/{name}") });
        json!({
            "tag_name": "v0.2.0",
            "html_url": format!("{BASE}/tag/v0.2.0"),
            "draft": false,
            "prerelease": false,
            "published_at": "2026-12-20T10:00:00Z",
            "body": "New: update check.\n\nMac (Apple Silicon) and Windows.",
            "assets": [asset("SHA256SUMS.txt"), asset("Juke-APM-Setup-win-x64.exe"), asset("Juke-APM-mac-arm64.dmg")]
        })
    }

    fn with(key: &str, value: Value) -> Value {
        let mut r = release();
        r[key] = value;
        r
    }

    fn notes(body: &str) -> String {
        parse_release(&with("body", json!(body)), "darwin", "arm64").unwrap().notes
    }

    #[test]
    fn versions_are_read_and_compared() {
        assert_eq!(parse_version("v1.2.3"), Some([1, 2, 3]));
        assert_eq!(parse_version("0.1.1-beta.2"), Some([0, 1, 1]));
        for bad in ["latest", "1.2", "1.x.3", "1.2.", "", "1..3"] {
            assert_eq!(parse_version(bad), None, "{bad}");
        }
        assert!(is_newer("0.2.0", "0.1.1"));
        assert!(is_newer("v0.1.10", "0.1.9"));
        assert!(!is_newer("0.1.1", "v0.1.1"));
        assert!(!is_newer("0.1.0", "1.0.0"));
        assert!(!is_newer("bad", "0.0.1"));
    }

    #[test]
    fn the_asset_is_chosen_by_platform() {
        assert!(asset_matches("Juke-APM-mac-arm64.dmg", "darwin", "arm64"));
        assert!(!asset_matches("Juke-APM-mac-arm64.dmg", "darwin", "x64"));
        assert!(asset_matches("Juke-APM-Setup-win-x64.exe", "win32", "x64"));
        assert!(asset_matches("Juke-APM.dmg", "darwin", "x64"));
        assert!(!asset_matches("SHA256SUMS.txt", "darwin", "arm64"));
        assert!(!asset_matches("Juke-APM-mac-arm64.dmg", "linux", "arm64"));
    }

    #[test]
    fn only_addresses_of_the_release_repository_are_trusted() {
        assert!(is_trusted_release_url(&format!("{BASE}/tag/v0.2.0")));
        for bad in [
            "http://github.com/aliemrevezir/juke-apm/releases/x",
            "https://github.com/someone/else/releases/x",
            "https://evil.example/aliemrevezir/juke-apm/releases/",
            "https://github.com@evil.example/aliemrevezir/juke-apm/releases/x",
            "https://github.com/aliemrevezir/juke-apm/releases/../../../someone/else",
            "javascript:alert(1)",
        ] {
            assert!(!is_trusted_release_url(bad), "{bad}");
        }
    }

    #[test]
    fn mac_and_windows_get_their_own_download() {
        let mac = parse_release(&release(), "darwin", "arm64").unwrap();
        assert_eq!(
            mac,
            ReleaseInfo {
                version: "0.2.0".into(),
                page_url: format!("{BASE}/tag/v0.2.0"),
                download_url: format!("{BASE}/download/v0.2.0/Juke-APM-mac-arm64.dmg"),
                notes: "New: update check.".into(),
                published_at: Some("2026-12-20T10:00:00Z".into()),
            }
        );
        let win = parse_release(&release(), "win32", "x64").unwrap();
        assert_eq!(win.download_url, format!("{BASE}/download/v0.2.0/Juke-APM-Setup-win-x64.exe"));
    }

    #[test]
    fn without_a_matching_file_the_release_page_is_used() {
        assert_eq!(parse_release(&release(), "darwin", "x64").unwrap().download_url, format!("{BASE}/tag/v0.2.0"));
    }

    #[test]
    fn untrusted_addresses_are_not_used() {
        let mut r = with("html_url", json!("https://evil.example/x"));
        r["assets"] = json!([{ "name": "Juke-APM-mac-arm64.dmg", "browser_download_url": "https://evil.example/a.dmg" }]);
        let r = parse_release(&r, "darwin", "arm64").unwrap();
        assert_eq!(r.page_url, RELEASES_PAGE);
        assert_eq!(r.download_url, RELEASES_PAGE);
    }

    #[test]
    fn drafts_pre_releases_and_broken_answers_are_refused() {
        let bad = [with("draft", json!(true)), with("prerelease", json!(true)), json!({ "message": "API rate limit exceeded" }), Value::Null];
        for r in bad {
            assert_eq!(parse_release(&r, "darwin", "arm64"), None, "{r}");
        }
    }

    #[test]
    fn notes_are_the_first_plain_paragraph_without_markdown() {
        let body = "## What's new\n\n- **Update check.** The app tells you when a [new version](https://x) is out.\n- Second item\n\n## Download";
        assert_eq!(notes(body), "Update check. The app tells you when a new version is out. Second item");
        assert_eq!(notes("## Only headings\n\n### More"), "");
        assert_eq!(notes("1. One [x] two\r\n> quoted `code`\r\n\r\nNext"), "One [x] two quoted code");
    }

    #[test]
    fn long_notes_are_shortened() {
        let n = notes(&"a".repeat(500));
        assert_eq!(n.chars().count(), 280);
        assert!(n.ends_with('…'));
    }

    // ── same cases as src/main/update.test.ts ──

    fn rel(tag: &str) -> Value {
        let mut r = release();
        r["tag_name"] = json!(tag);
        r["assets"] = json!([{ "name": "Juke-APM-mac-arm64.dmg", "browser_download_url": format!("{BASE}/download/{tag}/Juke-APM-mac-arm64.dmg") }]);
        r
    }

    fn ok(body: &Value) -> Result<(u16, Vec<u8>), String> {
        Ok((200, body.to_string().into_bytes()))
    }

    fn make(fetch: impl Fn() -> Result<(u16, Vec<u8>), String> + Send + Sync + 'static) -> UpdateChecker {
        UpdateChecker::with_fetch("0.1.1", "darwin", "arm64", Box::new(fetch), Box::new(|_| {}))
    }

    #[test]
    fn a_new_version_is_reported_as_available() {
        let seen = Arc::new(Mutex::new(vec![]));
        let sink = seen.clone();
        let on_status = move |s: &UpdateStatus| sink.lock().unwrap().push(serde_json::to_value(s).unwrap());
        let c = UpdateChecker::with_fetch("0.1.1", "darwin", "arm64", Box::new(|| ok(&rel("v0.2.0"))), Box::new(on_status));
        c.check();
        assert_eq!(c.available().unwrap().download_url, format!("{BASE}/download/v0.2.0/Juke-APM-mac-arm64.dmg"));
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0], json!({ "state": "checking", "current": "0.1.1" }));
        assert_eq!(seen[1]["state"], "available");
        assert!(seen[1]["checkedAt"].is_u64());
        assert_eq!(seen[1]["latest"]["pageUrl"], format!("{BASE}/tag/v0.2.0"));
        assert_eq!(seen.len(), 2);
    }

    #[test]
    fn the_same_or_an_older_version_is_up_to_date() {
        for tag in ["v0.1.1", "v0.1.0"] {
            let status = serde_json::to_value(make(move || ok(&rel(tag))).check()).unwrap();
            assert_eq!(status["state"], "up-to-date", "{tag}");
        }
    }

    #[test]
    fn http_errors_and_broken_answers_are_errors() {
        let error = |c: UpdateChecker| match c.check() {
            UpdateStatus::Error { error, .. } => error,
            other => panic!("{other:?}"),
        };
        assert_eq!(error(make(|| Ok((403, b"{}".to_vec())))), "HTTP 403");
        assert_eq!(error(make(|| ok(&json!({ "message": "x" })))), "unexpected answer");
        assert_eq!(error(make(|| Err("offline".into()))), "offline");
        error(make(|| Ok((200, b"<html>".to_vec()))));
    }

    #[test]
    fn a_known_new_version_survives_a_later_network_error() {
        let fail = Arc::new(AtomicBool::new(false));
        let f = fail.clone();
        let c = make(move || if f.load(Ordering::SeqCst) { Err("offline".into()) } else { ok(&rel("v0.2.0")) });
        c.check();
        fail.store(true, Ordering::SeqCst);
        assert!(matches!(c.check(), UpdateStatus::Available { .. }));
    }

    #[test]
    fn simultaneous_calls_send_one_request() {
        let count = Arc::new(AtomicUsize::new(0));
        let n = count.clone();
        let c = make(move || {
            n.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(200));
            ok(&rel("v0.2.0"))
        });
        std::thread::scope(|s| {
            for _ in 0..3 {
                s.spawn(|| assert!(matches!(c.check(), UpdateStatus::Available { .. })));
            }
        });
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }

    /// Needs the internet, so only on request: `cargo test -- --ignored`
    #[test]
    #[ignore]
    fn the_real_latest_release_is_read() {
        let c = UpdateChecker::new("0.0.1", "darwin", "arm64", Box::new(|_| {}));
        let status = c.check();
        let latest = c.available().unwrap_or_else(|| panic!("{status:?}"));
        assert!(latest.download_url.ends_with(".dmg"), "{latest:?}");
    }
}
