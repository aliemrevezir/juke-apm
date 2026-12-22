//! Rust twin of `src/shared/keymap.ts`: libuiohook key code → label (16 → "Q"), modifiers, mouse buttons.
//! Built from the same `src/shared/keycodes.json`.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde_json::{Map, Value};

const KEYCODES_JSON: &str = include_str!("../../src/shared/keycodes.json");

fn prettify(name: &str) -> String {
    let fixed = match name {
        "Backquote" => "`",
        "Minus" => "-",
        "Equal" => "=",
        "BracketLeft" => "[",
        "BracketRight" => "]",
        "Backslash" => "\\",
        "Semicolon" => ";",
        "Quote" => "'",
        "Comma" => ",",
        "Period" => ".",
        "Slash" => "/",
        "ArrowUp" => "↑",
        "ArrowDown" => "↓",
        "ArrowLeft" => "←",
        "ArrowRight" => "→",
        "Meta" => "Cmd",
        "MetaRight" => "Cmd R",
        "CtrlRight" => "Ctrl R",
        "AltRight" => "Alt R",
        "ShiftRight" => "Shift R",
        _ => return name.strip_prefix("Numpad").map_or_else(|| name.to_owned(), |rest| format!("Num {rest}")),
    };
    fixed.to_owned()
}

/// `Object.entries(codes)` order: array-index keys ascending, then the other keys in file order.
fn entries_in_js_order(map: &Map<String, Value>) -> Map<String, Value> {
    crate::jsfmt::js_key_order(map)
}

fn labels() -> &'static HashMap<u32, String> {
    static LABELS: OnceLock<HashMap<u32, String>> = OnceLock::new();
    LABELS.get_or_init(|| {
        let codes: Map<String, Value> = serde_json::from_str(KEYCODES_JSON).expect("keycodes.json");
        let mut m = HashMap::new();
        for (name, code) in &entries_in_js_order(&codes) {
            if let Some(code) = code.as_u64() {
                // First name wins, as in the TypeScript map
                m.entry(code as u32).or_insert_with(|| prettify(name));
            }
        }
        m
    })
}

pub fn key_label(code: u32) -> String {
    labels().get(&code).cloned().unwrap_or_else(|| format!("K{code}"))
}

pub fn is_modifier(code: u32) -> bool {
    matches!(
        key_label(code).as_str(),
        "Shift" | "Shift R" | "Ctrl" | "Ctrl R" | "Alt" | "Alt R" | "Cmd" | "Cmd R" | "CapsLock" | "NumLock"
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MouseButton {
    Left,
    Right,
    Middle,
    Other,
}

pub fn mouse_button(button: u32) -> MouseButton {
    match button {
        1 => MouseButton::Left,
        2 => MouseButton::Right,
        3 => MouseButton::Middle,
        _ => MouseButton::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_match_the_typescript_keymap() {
        assert_eq!(key_label(16), "Q");
        assert_eq!(key_label(2), "1");
        assert_eq!(key_label(57), "Space");
        assert_eq!(key_label(9999), "K9999");
        assert!(!is_modifier(16));
    }
}
