//! Tray icon and its menu, matching `createTray()` in `src/main/index.ts`.

use std::sync::Mutex;

use serde_json::{Map, Value};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

use crate::i18n::{self, t};
use crate::log::log;
use crate::{commands, window};

/// Managed state. The items are kept to change their labels with the language.
pub struct Tray {
    icon: TrayIcon,
    open: MenuItem<tauri::Wry>,
    overlay: CheckMenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
    tooltip: Mutex<String>,
}

fn lang(settings: &Map<String, Value>) -> &str {
    settings.get("language").and_then(Value::as_str).unwrap_or("en")
}

fn overlay_on(settings: &Map<String, Value>) -> bool {
    settings.get("overlay").and_then(Value::as_bool).unwrap_or(false)
}

/// Creates the tray icon. False when the system refused: then the app must not start without a window.
pub fn create(app: &App, settings: &Map<String, Value>) -> bool {
    match build(app, settings) {
        Ok(tray) => app.manage(tray),
        Err(e) => {
            log(format!("tray: could not create it: {e}"));
            false
        }
    }
}

fn build(app: &App, settings: &Map<String, Value>) -> tauri::Result<Tray> {
    let l = lang(settings);
    let open = MenuItem::with_id(app, "open", t(l, "tray.open"), true, None::<&str>)?;
    // The accelerator is only shown here; src/hotkey.rs registers it
    let overlay = CheckMenuItem::with_id(app, "overlay", t(l, "tray.overlay"), true, overlay_on(settings), Some(i18n::hotkey_accelerator()))?;
    let quit = MenuItem::with_id(app, "quit", t(l, "tray.quit"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &overlay, &PredefinedMenuItem::separator(app)?, &quit])?;

    let builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("Juke APM")
        // Windows habit: left click opens the window, right click the menu
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => window::show_main(app),
            "overlay" => commands::toggle_overlay(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                if !cfg!(target_os = "macos") {
                    window::show_main(tray.app_handle());
                }
            }
        });
    // The template image is black: macOS recolours it for the menu bar, on a dark Windows taskbar it would vanish
    let builder = if cfg!(target_os = "macos") {
        builder.icon_templated(tauri::include_image!("icons/tray.png"))
    } else {
        builder.icon(tauri::include_image!("icons/32x32.png"))
    };
    Ok(Tray { icon: builder.build(app)?, open, overlay, quit, tooltip: Mutex::default() })
}

/// The settings changed: labels follow the language, the check mark the overlay setting.
pub fn refresh(app: &AppHandle, settings: &Map<String, Value>) {
    let Some(tray) = app.try_state::<Tray>() else { return };
    let l = lang(settings);
    let _ = tray.open.set_text(t(l, "tray.open"));
    let _ = tray.overlay.set_text(t(l, "tray.overlay"));
    let _ = tray.overlay.set_checked(overlay_on(settings));
    let _ = tray.quit.set_text(t(l, "tray.quit"));
}

/// Called four times a second with the `AppState`; talks to the system only when the text changed.
pub fn update_tooltip(app: &AppHandle, state: &Value) {
    let Some(tray) = app.try_state::<Tray>() else { return };
    let text = tooltip(state);
    {
        let mut shown = tray.tooltip.lock().unwrap();
        if *shown == text {
            return;
        }
        shown.clone_from(&text);
    }
    let _ = tray.icon.set_tooltip(Some(text));
}

/// `trayTooltip`
fn tooltip(state: &Value) -> String {
    let live = &state["live"];
    let recording = if live["recording"] == true {
        let minutes = (live["elapsedSec"].as_f64().unwrap_or(0.0) / 60.0).floor();
        t(state["settings"]["language"].as_str().unwrap_or("en"), "tray.recording").replace("{n}", &minutes.to_string())
    } else {
        String::new()
    };
    format!("Juke APM — {} APM · {} CPS{recording}", live["apm60"], live["cps1"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tooltip_shows_the_live_numbers_and_the_recording_time() {
        let mut s = json!({ "live": { "apm60": 142, "cps1": 3, "recording": false, "elapsedSec": 0 }, "settings": { "language": "tr" } });
        assert_eq!(tooltip(&s), "Juke APM — 142 APM · 3 CPS");
        s["live"]["recording"] = json!(true);
        s["live"]["elapsedSec"] = json!(754);
        assert_eq!(tooltip(&s), "Juke APM — 142 APM · 3 CPS · kayıt 12 dk");
    }
}
