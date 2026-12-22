//! Writes exports (CSV, share card) to disk. The only path ever written is the one the user picks in the system's
//! save dialog; the UI can suggest a file name and nothing more.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::{json, Value};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::jsfmt::{js_round, num};

const PNG_PREFIX: &str = "data:image/png;base64,";
const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G'];

/// Shows the save dialog and writes `content` to the chosen file. False: the user cancelled. Blocking, call it
/// off the main thread.
pub fn save_as(app: &AppHandle, name: &str, kind: (&str, &str), dir: Option<PathBuf>, content: &[u8]) -> Result<bool, String> {
    let (label, extension) = kind;
    let mut dialog = app.dialog().file().set_file_name(suggested_name(name, extension)).add_filter(label, &[extension]);
    if let Some(dir) = dir {
        dialog = dialog.set_directory(dir);
    }
    let Some(picked) = dialog.blocking_save_file() else { return Ok(false) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, content).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Only the file name counts, so a suggestion cannot point the dialog at another folder.
fn suggested_name(raw: &str, extension: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    match Path::new(last).extension() {
        Some(e) if e.eq_ignore_ascii_case(extension) => last.to_owned(),
        _ => format!("juke-apm.{extension}"),
    }
}

/// The bytes of a PNG data URL, or None when it is anything else.
pub fn decode_png(data_url: &str) -> Option<Vec<u8>> {
    let png = base64::engine::general_purpose::STANDARD.decode(data_url.strip_prefix(PNG_PREFIX)?).ok()?;
    (png.len() >= 8 && png.starts_with(PNG_MAGIC)).then_some(png)
}

/// Properties of `share_card_saved` (`shareCardEventProps` in `src/shared/shareCard.ts`): no account names.
pub fn share_card_event_props(rec: &Value) -> Value {
    let champion = rec["game"]["champion"].as_str().map(str::trim).filter(|c| !c.is_empty() && *c != "-");
    let rounded = |v: &Value| num(js_round(v.as_f64().unwrap_or(0.0)));
    json!({ "champion": champion, "apm_avg": rounded(&rec["apm"]["avg"]), "apm_peak": rounded(&rec["apm"]["peak60"]) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_suggestion_is_only_a_file_name() {
        assert_eq!(suggested_name("juke-apm-ahri-2026-12-22.png", "png"), "juke-apm-ahri-2026-12-22.png");
        assert_eq!(suggested_name("../../.ssh/x.csv", "csv"), "x.csv");
        assert_eq!(suggested_name("C:\\Windows\\x.csv", "csv"), "x.csv");
        for bad in ["", "x", "x.sh", "..", "a/", ".csv"] {
            assert_eq!(suggested_name(bad, "csv"), "juke-apm.csv", "{bad}");
        }
    }

    #[test]
    fn only_png_data_urls_are_accepted() {
        let url = |bytes: &[u8]| format!("{PNG_PREFIX}{}", base64::engine::general_purpose::STANDARD.encode(bytes));
        let png = b"\x89PNG\r\n\x1a\nrest";
        assert_eq!(decode_png(&url(png)).as_deref(), Some(&png[..]));
        assert_eq!(decode_png(&url(b"<svg></svg>")), None);
        assert_eq!(decode_png(&url(b"\x89PNG")), None, "too short");
        assert_eq!(decode_png("data:image/png;base64,***"), None);
        assert_eq!(decode_png("data:text/html;base64,AAAA"), None);
    }

    #[test]
    fn the_share_card_event_has_no_account_names() {
        let rec = json!({ "apm": { "avg": 182.5, "peak60": 260.4 }, "game": { "champion": "Ahri", "riotId": "Someone#EUW" } });
        assert_eq!(share_card_event_props(&rec), json!({ "champion": "Ahri", "apm_avg": 183, "apm_peak": 260 }));
        assert_eq!(share_card_event_props(&json!({ "apm": { "avg": 1.0, "peak60": 2.0 }, "game": null }))["champion"], Value::Null);
    }
}
