// Compiles libuiohook (vendor/libuiohook, LGPL-3.0) statically with `cc`; Rust calls it over FFI.
// Defines and linked frameworks match uiohook-napi's binding.gyp, which the Electron build uses.
fn main() {
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap();
    let v = "vendor/libuiohook";

    let mut b = cc::Build::new();
    b.include(format!("{v}/include"))
        .include(format!("{v}/src"))
        .file(format!("{v}/src/logger.c"))
        .file("native/shim.c")
        .warnings(false);

    let platform_dir = match os.as_str() {
        "macos" => {
            for d in ["__MACOSX_CORE__", "USE_IOKIT", "USE_APPLICATION_SERVICES", "USE_OBJC"] {
                b.define(d, None);
            }
            b.file("native/shim_mac.m").file("native/permission_mac.m");
            for f in ["IOKit", "Carbon", "ApplicationServices", "AppKit", "CoreFoundation", "ServiceManagement"] {
                println!("cargo:rustc-link-lib=framework={f}");
            }
            "darwin"
        }
        "windows" => {
            // SetWindowsHookEx / GetMessage / EnumDisplayMonitors
            println!("cargo:rustc-link-lib=user32");
            println!("cargo:rustc-link-lib=advapi32");
            "windows"
        }
        other => panic!("Juke APM builds for macOS and Windows only, not {other}"),
    };

    b.include(format!("{v}/src/{platform_dir}"));
    for f in ["input_helper.c", "input_hook.c", "post_event.c", "system_properties.c"] {
        b.file(format!("{v}/src/{platform_dir}/{f}"));
    }
    b.compile("uiohook");

    println!("cargo:rerun-if-changed=native");
    println!("cargo:rerun-if-changed=vendor");
    println!("cargo:rerun-if-changed=../src/shared/keycodes.json");

    // Declared commands need a permission per window (capabilities/*.json), so the overlay page can only read
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("failed to run tauri-build");
}

/// Every command in the `generate_handler!` list of src/main.rs (a test there compares the two).
const COMMANDS: &[&str] = &[
    "state_get",
    "settings_get",
    "settings_update",
    "matches_list",
    "matches_get",
    "matches_delete",
    "matches_key_totals",
    "matches_open_folder",
    "session_start_manual",
    "session_stop_manual",
    "hook_restart",
    "hook_open_permission_settings",
    "app_info",
    "app_open_log",
    "matches_save_share_card",
    "save_csv",
    "update_get",
    "update_check",
    "update_download",
    "update_open_notes",
];
