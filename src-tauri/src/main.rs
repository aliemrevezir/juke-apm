//! Juke APM: windows, tray, commands and the start and end of the app. Up to 0.2.0 it was an Electron app; notes
//! such as "as in 0.2" mark what existing users and their data rely on.
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

mod analytics;
mod client_watch;
mod commands;
mod core;
mod doctor;
mod engine;
mod export;
mod focus;
mod game;
mod hook;
mod hotkey;
mod http;
mod i18n;
mod jsfmt;
mod keymap;
mod lcu;
mod liveclient;
mod log;
mod migrate;
mod online;
mod overlay;
mod paths;
mod permission;
mod startup;
mod store;
mod tray;
mod update;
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
    if std::env::args().any(|a| a == doctor::FLAG) {
        std::process::exit(doctor::run());
    }
    if std::env::args().any(|a| a == client_watch::FLAG) {
        return client_watch::run();
    }
    let context = tauri::generate_context!();
    let release = startup::is_release(&context.config().identifier);
    let data = paths::data_dir();
    // Before anything creates the data folder. Test builds have a folder of their own and take over nothing.
    let legacy = data.parent().filter(|_| release).map(|parent| parent.join(migrate::LEGACY_DIR_NAME));
    let migration = legacy.as_deref().map_or(migrate::MigrateResult::Skipped, |l| migrate::migrate_legacy_data(&data, l));
    let new_install = store::prepare_new_install(&data, legacy.as_deref());
    let log_path = paths::log_path(&data);
    log::init(log_path.clone());
    log::log(format!(
        "app start version={} platform={} data={}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        data.display()
    ));
    if migration != migrate::MigrateResult::Skipped {
        log::log(format!("legacy data: {migration:?}"));
    }
    match new_install {
        Ok(true) => log::log("new installation: listens only during matches"),
        Ok(false) => {}
        Err(e) => log::log(format!("settings of the new installation not written: {e}")),
    }
    if !release {
        log::log("development or test build: no usage statistics, no automatic update checks");
    }

    let builder = tauri::Builder::default()
        // Must be registered first: a second launch only brings the running window forward. Not a hidden one, which
        // nobody asked to see.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !startup::should_start_hidden(args) {
                window::show_main(app);
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    let app = builder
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
            commands::matches_save_share_card,
            commands::save_csv,
            commands::update_get,
            commands::update_check,
            commands::update_download,
            commands::update_open_notes,
        ])
        .setup(move |app| {
            let version = app.package_info().version.to_string();
            let core = Arc::new(Core::open(&data, &version));
            app.manage(core.clone());
            app.manage(commands::start_analytics(&core, &data, &version, release));
            let updates = commands::update_checker(app.handle(), &version);
            app.manage(updates.clone());
            app.manage(lcu::resolver::ResultResolver::default());
            hook::init(Box::new(HookSink { core: core.clone(), app: app.handle().clone() }));
            commands::apply_listen_mode(&core);
            commands::spawn_state_loop(app.handle().clone());
            game::spawn(app.handle());
            app.manage(hotkey::install(app));
            overlay::spawn(app.handle());
            let settings = core.settings();
            let has_tray = tray::create(app, &settings);
            if settings["launchAtLogin"] == true {
                std::thread::spawn(|| startup::apply_login_item(true));
            }
            // Again on every start: the app may have moved, and on Windows an update ends the watcher
            if settings["openWithClient"] == true {
                let identifier = app.config().identifier.clone();
                std::thread::spawn(move || client_watch::apply(true, &identifier));
            }
            // `--hidden`: only the tray, no window and no Dock icon. Without the permission the window opens anyway,
            // because nothing else would say that the app cannot count.
            let hidden = has_tray && startup::should_start_hidden(std::env::args()) && hook::trusted();
            log::log(format!("startup: hidden={hidden}"));
            if hidden {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            } else {
                window::show_main(app.handle());
            }
            if release {
                updates.spawn();
            }
            Ok(())
        })
        .build(context)
        .expect("failed to build the Tauri app");

    app.run(|handle, event| match event {
        // macOS: clicking the Dock icon brings back a hidden window.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows: false, .. } => window::show_main(handle),
        // Every way out ends here: tray, Cmd+Q, closing the window without the tray, and on Windows also
        // logging off or shutting down (tao turns WM_ENDSESSION into this event before the process ends).
        // First of all, save the open session.
        RunEvent::Exit => {
            if let Some(core) = handle.try_state::<Arc<Core>>() {
                commands::capture_events(handle, &core.finish_active("quit", jsfmt::now_ms()));
            }
            if let Some(hotkey) = handle.try_state::<hotkey::Hotkey>() {
                hotkey.dispose(&hotkey::SystemShortcuts(handle.clone()));
            }
            hook::shutdown();
            if let Some(analytics) = handle.try_state::<analytics::Analytics>() {
                analytics.flush(analytics::FLUSH_TIMEOUT);
            }
            log::log("app exit");
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    /// A command needs three entries: the handler list, build.rs and the main window's capability. A missing one
    /// would only show as an error at run time.
    #[test]
    fn every_command_is_declared_and_allowed_in_the_main_window() {
        let handlers: Vec<&str> = include_str!("main.rs")
            .lines()
            .filter_map(|l| l.trim().strip_prefix("commands::")?.strip_suffix(','))
            .collect();
        assert!(handlers.len() >= 20);
        for name in handlers {
            assert!(include_str!("../build.rs").contains(&format!("\"{name}\"")), "build.rs: {name}");
            let permission = format!("\"allow-{}\"", name.replace('_', "-"));
            assert!(include_str!("../capabilities/main.json").contains(&permission), "main.json: {name}");
        }
    }
}
