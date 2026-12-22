//! The few strings Rust shows itself: the tray. `gen/i18n.json` is exported from `src/shared/i18n` by a vitest
//! test (`rustExport.test.ts`), which also fails when the file is stale. Toasts are translated in the renderer.

use std::sync::OnceLock;

use serde_json::Value;

fn data() -> &'static Value {
    static DATA: OnceLock<Value> = OnceLock::new();
    DATA.get_or_init(|| serde_json::from_str(include_str!("../gen/i18n.json")).expect("gen/i18n.json"))
}

/// `key` in `lang`; an unknown language falls back to English, an unknown key to itself.
pub fn t<'a>(lang: &str, key: &'a str) -> &'a str {
    let find = |lang: &str| data()[lang][key].as_str();
    find(lang).or_else(|| find("en")).unwrap_or(key)
}

/// The overlay shortcut, in the form Electron and the global-shortcut plugin both parse.
pub fn hotkey_accelerator() -> &'static str {
    data()["hotkey"]["accelerator"].as_str().unwrap_or_default()
}

/// The overlay shortcut as shown to the user.
pub fn hotkey_label() -> &'static str {
    data()["hotkey"][if cfg!(target_os = "macos") { "mac" } else { "other" }].as_str().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_and_falls_back() {
        assert_eq!(t("tr", "tray.quit"), "Çıkış");
        assert_eq!(t("en", "tray.quit"), "Quit");
        assert_eq!(t("xx", "tray.quit"), "Quit");
        assert_eq!(t("en", "nope"), "nope");
    }
}
