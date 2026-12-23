//! Main window, matching `createWindow()` in `src/main/index.ts`.

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::log::log;
use crate::core::Core;

pub const MAIN: &str = "main";

/// Shows the main window, creating it the first time.
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    // After a hidden start the Dock icon comes back together with the window
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    let win = match app.get_webview_window(MAIN) {
        Some(w) => w,
        None => match create_main(app) {
            Ok(w) => w,
            Err(e) => {
                log(format!("window: could not create the main window: {e}"));
                return;
            }
        },
    };
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

fn create_main<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("Juke APM")
        .inner_size(1120.0, 740.0)
        .min_inner_size(820.0, 560.0)
        .background_color(tauri::window::Color(0x18, 0x18, 0x1a, 0xff))
        // Shown once the page has loaded, so the window never flashes white.
        .visible(false)
        // Only the app's own pages; links never open inside the app.
        .on_navigation(|url| is_app_url(url.scheme(), url.host_str()))
        .on_page_load(|w, p| {
            if p.event() == PageLoadEvent::Finished {
                let _ = w.show();
            }
        });

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(14.0, 14.0));

    let win = builder.build()?;

    let handle = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            // Like Electron: with "keep running in tray" on, closing only hides the window.
            // The tray, the Dock icon or a second launch brings it back.
            let keep = handle.try_state::<std::sync::Arc<Core>>().map(|c| c.settings());
            if keep.and_then(|s| s.get("keepRunningInTray").and_then(|v| v.as_bool())).unwrap_or(true) {
                api.prevent_close();
                if let Some(w) = handle.get_webview_window(MAIN) {
                    let _ = w.hide();
                }
            } else {
                // The hidden overlay window would keep the app alive
                handle.exit(0);
            }
        }
    });
    Ok(win)
}

/// The app origin: `tauri://localhost` on macOS, `http(s)://tauri.localhost` on Windows, and the Vite dev
/// server in `tauri dev`.
pub fn is_app_url(scheme: &str, host: Option<&str>) -> bool {
    matches!((scheme, host), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
        || (cfg!(debug_assertions) && scheme == "http" && host == Some("localhost"))
}

#[cfg(test)]
mod tests {
    use super::is_app_url;

    #[test]
    fn allows_only_the_app_origin() {
        assert!(is_app_url("tauri", Some("localhost")));
        assert!(is_app_url("https", Some("tauri.localhost")));
        assert!(!is_app_url("https", Some("github.com")));
        assert!(!is_app_url("file", None));
    }
}
