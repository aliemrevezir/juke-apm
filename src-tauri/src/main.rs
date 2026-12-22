//! Juke APM, Tauri shell. Built next to the Electron app, which stays the shipping build until the cut-over
//! (docs/tauri-migration-plan.md). Phase 4: input capture, the Rust metrics engine, automatic
//! recording of matches with their results, and manual sessions.
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

mod commands;
mod core;
mod engine;
mod focus;
mod game;
mod hook;
mod http;
mod jsfmt;
mod keymap;
mod lcu;
mod liveclient;
mod log;
mod paths;
mod store;
mod window;

use std::path::PathBuf;
use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, RunEvent};

use crate::core::Core;

pub struct AppPaths {
    pub data: PathBuf,
    pub log: PathBuf,
}

/// Hook events go straight into the core; status changes go to the UI.
struct HookSink {
    core: Arc<Core>,
    app: AppHandle,
}

impl hook::Sink for HookSink {
    fn key_down(&self, code: u32, t: f64) {
        self.core.key_down(code, t);
    }
    fn key_up(&self, code: u32) {
        self.core.key_up(code);
    }
    fn mouse_down(&self, button: u32, t: f64) {
        self.core.mouse_down(button, t);
    }
    fn status_changed(&self, status: Value) {
        // Keys held while the hook stops must not stay "down"
        if status["state"] != "running" {
            self.core.release_all_keys();
        }
        let _ = self.app.emit("hook:status", status);
    }
}

fn main() {
    let data = paths::data_dir();
    let log_path = paths::log_path(&data);
    log::init(log_path.clone());
    log::log(format!(
        "app start version={} platform={} data={}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        data.display()
    ));

    let app = tauri::Builder::default()
        // Must be registered first: a second launch only brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| window::show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .manage(AppPaths { data: data.clone(), log: log_path })
        .invoke_handler(tauri::generate_handler![
            commands::state_get,
            commands::settings_get,
            commands::settings_update,
            commands::matches_list,
            commands::matches_get,
            commands::matches_delete,
            commands::matches_key_totals,
            commands::matches_open_folder,
            commands::session_start_manual,
            commands::session_stop_manual,
            commands::hook_restart,
            commands::hook_open_permission_settings,
            commands::app_info,
            commands::app_open_log,
        ])
        .setup(move |app| {
            let version = app.package_info().version.to_string();
            let core = Arc::new(Core::open(&data, &version));
            app.manage(core.clone());
            app.manage(lcu::resolver::ResultResolver::default());
            hook::init(Box::new(HookSink { core: core.clone(), app: app.handle().clone() }));
            commands::apply_listen_mode(&core);
            commands::spawn_state_loop(app.handle().clone());
            game::spawn(app.handle());
            window::show_main(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Tauri app");

    app.run(|handle, event| match event {
        // macOS: clicking the Dock icon brings back a hidden window.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows: false, .. } => window::show_main(handle),
        RunEvent::Exit => {
            if let Some(core) = handle.try_state::<Arc<Core>>() {
                // Save an open session before quitting (the full quit flow comes in phase 5)
                let _ = core.finish_active("quit", jsfmt::now_ms());
            }
            hook::shutdown();
            log::log("app exit");
        }
        _ => {}
    });
}
