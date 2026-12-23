//! The system-wide shortcut that turns the overlay on and off, also while the game is in front. Twin of
//! `src/main/overlay/hotkey.ts`. When another application holds it, the app runs on without it and Settings
//! says so.

use std::sync::Mutex;

use tauri::{App, AppHandle};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::commands;
use crate::i18n;
use crate::jsfmt::now_ms;
use crate::log::log;

/// A held key can repeat; presses within this time are ignored.
pub const TOGGLE_DEBOUNCE_MS: f64 = 400.0;

/// The part of the shortcut plugin in use, so tests can stand in for it.
pub trait ShortcutApi {
    fn register(&self, accelerator: &str, on_press: Box<dyn Fn() + Send + Sync>) -> Result<(), String>;
    fn unregister(&self, accelerator: &str);
}

/// Managed state: is the shortcut ours?
pub struct Hotkey {
    pub registered: bool,
}

pub fn register(api: &dyn ShortcutApi, on_toggle: impl Fn() + Send + Sync + 'static, now: impl Fn() -> f64 + Send + Sync + 'static) -> Hotkey {
    let last = Mutex::new(f64::NEG_INFINITY);
    let result = api.register(
        i18n::hotkey_accelerator(),
        Box::new(move || {
            let t = now();
            {
                let mut last = last.lock().unwrap();
                if t - *last < TOGGLE_DEBOUNCE_MS {
                    return;
                }
                *last = t;
            }
            on_toggle();
        }),
    );
    if let Err(e) = &result {
        log(format!("overlay shortcut: not registered: {e}"));
    }
    Hotkey { registered: result.is_ok() }
}

impl Hotkey {
    pub fn dispose(&self, api: &dyn ShortcutApi) {
        if self.registered {
            api.unregister(i18n::hotkey_accelerator());
        }
    }
}

pub struct SystemShortcuts(pub AppHandle);

impl ShortcutApi for SystemShortcuts {
    fn register(&self, accelerator: &str, on_press: Box<dyn Fn() + Send + Sync>) -> Result<(), String> {
        self.0
            .global_shortcut()
            .on_shortcut(accelerator, move |_app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    on_press();
                }
            })
            .map_err(|e| e.to_string())
    }

    fn unregister(&self, accelerator: &str) {
        let _ = self.0.global_shortcut().unregister(accelerator);
    }
}

/// Registers the real shortcut. Call on the main thread.
pub fn install(app: &App) -> Hotkey {
    let handle = app.handle().clone();
    let hotkey = register(&SystemShortcuts(handle.clone()), move || commands::toggle_overlay(&handle), now_ms);
    log(format!("overlay shortcut: {} registered={}", i18n::hotkey_accelerator(), hotkey.registered));
    hotkey
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
    use std::sync::Arc;

    // ── same cases as src/main/overlay/hotkey.test.ts ──

    type Handlers = Mutex<HashMap<String, Box<dyn Fn() + Send + Sync>>>;

    #[derive(Default)]
    struct FakeApi {
        taken: bool,
        handlers: Handlers,
    }

    impl ShortcutApi for FakeApi {
        fn register(&self, accelerator: &str, on_press: Box<dyn Fn() + Send + Sync>) -> Result<(), String> {
            if self.taken {
                return Err("taken".into());
            }
            self.handlers.lock().unwrap().insert(accelerator.into(), on_press);
            Ok(())
        }
        fn unregister(&self, accelerator: &str) {
            self.handlers.lock().unwrap().remove(accelerator);
        }
    }

    impl FakeApi {
        fn press(&self) {
            self.handlers.lock().unwrap()["Control+Shift+O"]();
        }
    }

    fn rig() -> (FakeApi, Arc<AtomicU32>, Arc<AtomicU64>, Hotkey) {
        let api = FakeApi::default();
        let toggles = Arc::new(AtomicU32::new(0));
        let clock = Arc::new(AtomicU64::new(1_000));
        let (n, c) = (toggles.clone(), clock.clone());
        let hotkey = register(&api, move || { n.fetch_add(1, Ordering::SeqCst); }, move || c.load(Ordering::SeqCst) as f64);
        (api, toggles, clock, hotkey)
    }

    #[test]
    fn registers_ctrl_shift_o_and_a_press_toggles_once() {
        let (api, toggles, _, hotkey) = rig();
        assert!(hotkey.registered);
        assert_eq!(api.handlers.lock().unwrap().len(), 1);
        api.press();
        assert_eq!(toggles.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn repeats_while_held_do_not_flicker() {
        let (api, toggles, clock, _) = rig();
        api.press();
        clock.fetch_add(TOGGLE_DEBOUNCE_MS as u64 - 50, Ordering::SeqCst);
        api.press();
        assert_eq!(toggles.load(Ordering::SeqCst), 1);
        clock.fetch_add(100, Ordering::SeqCst);
        api.press();
        assert_eq!(toggles.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_shortcut_taken_by_another_app_is_reported_and_does_not_crash() {
        let api = FakeApi { taken: true, ..Default::default() };
        assert!(!register(&api, || {}, || 0.0).registered);
    }

    #[test]
    fn dispose_releases_the_shortcut() {
        let (api, _, _, hotkey) = rig();
        hotkey.dispose(&api);
        assert!(api.handlers.lock().unwrap().is_empty());
    }

    #[test]
    fn the_real_plugin_can_parse_the_accelerator() {
        assert!(i18n::hotkey_accelerator().parse::<tauri_plugin_global_shortcut::Shortcut>().is_ok());
    }
}
