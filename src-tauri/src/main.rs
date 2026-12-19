//! Juke APM, Tauri shell. Built next to the Electron app, which stays the shipping build until the cut-over
//! (docs/tauri-migration-plan.md). Phase 2: main window and the read path over the real data folder.
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

mod commands;
mod log;
mod paths;
mod store;
mod window;

use std::path::PathBuf;

use tauri::RunEvent;

pub struct AppPaths {
    pub data: PathBuf,
    pub log: PathBuf,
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
        .manage(AppPaths { data, log: log_path })
        .invoke_handler(tauri::generate_handler![
            commands::settings_get,
            commands::matches_list,
            commands::matches_get,
            commands::matches_key_totals,
            commands::matches_open_folder,
            commands::app_info,
            commands::app_open_log,
        ])
        .setup(|app| {
            window::show_main(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Tauri app");

    app.run(|handle, event| {
        let _ = &handle; // only the macOS arm below uses it
        // macOS: clicking the Dock icon brings back a hidden window.
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { has_visible_windows: false, .. } = event {
            window::show_main(handle);
        }
        if let RunEvent::Exit = event {
            log::log("app exit");
        }
    });
}
