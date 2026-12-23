//! In-game overlay: transparent, frameless, never takes the focus, lets clicks through to the game, stays above
//! the game's full-screen window, in the top right corner of the display the game is on. Twin of
//! `src/main/overlay/` (visibility.ts, window.ts, gameWindow.ts).
//!
//! One thread decides (`Overlay::step`), several times a second and at once after `nudge`. Only the window calls
//! themselves run on the main thread (`Screen`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::core::Core;
use crate::jsfmt::now_ms;
use crate::log::log;
use crate::window::is_app_url;

pub const LABEL: &str = "overlay";
pub const WIDTH: f64 = 236.0;
pub const HEIGHT: f64 = 118.0;
const MARGIN: f64 = 12.0;
/// While the overlay is up, check this often whether the game moved to another display
pub const RELOCATE_MS: f64 = 10_000.0;
/// Hiding waits this long when only the focus left the game (notification, quick alt-tab), so nothing flickers
pub const HIDE_GRACE_MS: f64 = 1_500.0;
const STEP: Duration = Duration::from_millis(250);

// ── when ──

#[derive(Debug, Clone, Copy)]
pub struct OverlayInputs {
    pub enabled: bool,
    /// The match clock runs (not the loading screen) and the match has not ended
    pub running: bool,
    pub focus_known: bool,
    pub focus_is_lol: bool,
}

impl OverlayInputs {
    /// Setting on, match running, game in front. An unknown front application does not hide the overlay.
    pub fn should_show(self) -> bool {
        self.enabled && self.running && (!self.focus_known || self.focus_is_lol)
    }

    /// Turned off, or the match is over: hide without the grace time
    fn hide_at_once(self) -> bool {
        !self.enabled || !self.running
    }
}

/// Shows at once, hides after `HIDE_GRACE_MS` unless told to do it immediately. Returns what to apply now.
#[derive(Debug, Default)]
pub struct VisibilityGate {
    hide_at: Option<f64>,
}

impl VisibilityGate {
    pub fn set(&mut self, visible: bool, immediate: bool, now: f64) -> Option<bool> {
        if visible || immediate {
            self.hide_at = None;
            return Some(visible);
        }
        self.hide_at.get_or_insert(now + HIDE_GRACE_MS);
        None
    }

    /// Is a delayed hide due?
    pub fn poll(&mut self, now: f64) -> Option<bool> {
        self.hide_at.take_if(|at| now >= *at).map(|_| false)
    }
}

// ── where ──

/// macOS: points in global display space. Windows: physical pixels of the virtual screen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Display {
    pub name: String,
    pub bounds: Rect,
    /// Without the menu bar, Dock or taskbar
    pub work_area: Rect,
    /// `Rect` units per logical pixel: 1 on macOS, the display scale on Windows
    pub unit: f64,
}

/// The display that shows most of `rect`, else the closest one.
fn display_of(rect: Rect, displays: &[Display]) -> Option<&Display> {
    let overlap = |d: &Display| {
        let b = d.bounds;
        let w = (rect.x + rect.width).min(b.x + b.width) - rect.x.max(b.x);
        let h = (rect.y + rect.height).min(b.y + b.height) - rect.y.max(b.y);
        w.max(0.0) * h.max(0.0)
    };
    let distance = |d: &Display| {
        let center = |r: Rect| (r.x + r.width / 2.0, r.y + r.height / 2.0);
        let ((ax, ay), (bx, by)) = (center(rect), center(d.bounds));
        (ax - bx).hypot(ay - by)
    };
    displays.iter().max_by(|a, b| overlap(a).total_cmp(&overlap(b)).then(distance(b).total_cmp(&distance(a))))
}

/// Top left point of the overlay in the top right corner of the display.
fn corner(d: &Display) -> (f64, f64) {
    let a = d.work_area;
    (a.x + a.width - (WIDTH + MARGIN) * d.unit, a.y + MARGIN * d.unit)
}

/// The system behind the overlay; tests use a fake.
pub trait Stage {
    /// The game's window, if it can be found
    fn game_window(&mut self) -> Option<Rect>;
    /// All displays, the primary one first
    fn displays(&mut self) -> Vec<Display>;
    /// Shows the overlay there without activating it, or moves it there
    fn show(&mut self, at: (f64, f64));
    fn hide(&mut self);
}

#[derive(Debug, Default)]
pub struct Overlay {
    gate: VisibilityGate,
    wanted: bool,
    /// Where it is shown now
    shown_at: Option<(f64, f64)>,
    /// Where the game was last seen, for when the look-up fails
    last_game: Option<Rect>,
    next_look: f64,
}

impl Overlay {
    pub fn is_visible(&self) -> bool {
        self.shown_at.is_some()
    }

    pub fn step(&mut self, inputs: &dyn Fn() -> OverlayInputs, stage: &mut dyn Stage, now: f64) {
        let i = inputs();
        let change = self.gate.set(i.should_show(), i.hide_at_once(), now).or_else(|| self.gate.poll(now));
        self.wanted = change.unwrap_or(self.wanted);
        if !self.wanted {
            self.next_look = now;
            if self.shown_at.take().is_some() {
                stage.hide();
                log("overlay: hidden");
            }
            return;
        }
        if now < self.next_look {
            return;
        }
        self.next_look = now + RELOCATE_MS;
        let game = stage.game_window();
        self.last_game = game.or(self.last_game);
        let displays = stage.displays();
        if self.is_visible() {
            // Not found this time: stay where we are
            if let Some(d) = game.and_then(|g| display_of(g, &displays)) {
                self.put(d, "game-window", stage);
            }
            return;
        }
        // The look-up takes a moment; the overlay may have been turned off meanwhile
        if !inputs().should_show() {
            self.next_look = now;
            return;
        }
        // Never the cursor's display: the mouse can be anywhere when the overlay comes up
        let (display, source) = match self.last_game.and_then(|g| display_of(g, &displays)) {
            Some(d) => (Some(d), if game.is_some() { "game-window" } else { "last-known" }),
            None => (displays.first(), "primary"),
        };
        match display {
            Some(d) => self.put(d, source, stage),
            None => log("overlay: no display found"),
        }
    }

    fn put(&mut self, d: &Display, source: &str, stage: &mut dyn Stage) {
        let at = corner(d);
        if self.shown_at == Some(at) {
            return;
        }
        let what = if self.is_visible() { "moved" } else { "shown" };
        self.shown_at = Some(at);
        stage.show(at);
        log(format!("overlay: {what} display={:?} source={source}", d.name));
    }
}

// ── the real thing ──

/// Read by the state loop: the overlay page needs `state:update` only while it is shown.
static VISIBLE: AtomicBool = AtomicBool::new(false);

pub fn is_visible() -> bool {
    VISIBLE.load(Ordering::Relaxed)
}

/// Managed state: wakes the overlay thread.
pub struct Nudge(Mutex<Sender<()>>);

/// Something the overlay depends on changed (setting, match, focus): decide now instead of at the next step.
pub fn nudge(app: &AppHandle) {
    if let Some(n) = app.try_state::<Nudge>() {
        let _ = n.0.lock().unwrap().send(());
    }
}

pub fn spawn(app: &AppHandle) {
    let (tx, rx) = mpsc::channel();
    app.manage(Nudge(Mutex::new(tx)));
    let app = app.clone();
    std::thread::Builder::new().name("overlay".into()).spawn(move || run(app, rx)).expect("overlay thread");
}

fn run(app: AppHandle, wake: Receiver<()>) {
    let core = app.state::<Arc<Core>>().inner().clone();
    let mut overlay = Overlay::default();
    let mut screen = Screen { app };
    loop {
        match wake.recv_timeout(STEP) {
            Ok(()) => while wake.try_recv().is_ok() {},
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        overlay.step(&|| core.overlay_inputs(), &mut screen, now_ms());
        VISIBLE.store(overlay.is_visible(), Ordering::Relaxed);
    }
}

/// Finds the game client's window through the window list (native/shim_mac.m, native/shim.c). Positions only.
fn find_game_window() -> Option<Rect> {
    extern "C" {
        fn juke_game_window(rect: *mut f64) -> i32;
    }
    let mut r = [0f64; 4];
    let found = unsafe { juke_game_window(r.as_mut_ptr()) } == 1;
    found.then_some(Rect { x: r[0], y: r[1], width: r[2], height: r[3] })
}

struct Screen {
    app: AppHandle,
}

impl Screen {
    fn on_main(&self, f: impl FnOnce(&AppHandle) -> Result<(), String> + Send + 'static) {
        let app = self.app.clone();
        let _ = self.app.run_on_main_thread(move || {
            if let Err(e) = f(&app) {
                log(format!("overlay: {e}"));
            }
        });
    }
}

impl Stage for Screen {
    fn game_window(&mut self) -> Option<Rect> {
        find_game_window()
    }

    fn displays(&mut self) -> Vec<Display> {
        let primary = self.app.primary_monitor().ok().flatten().map(|m| *m.position());
        let mut monitors = self.app.available_monitors().unwrap_or_default();
        monitors.sort_by_key(|m| Some(*m.position()) != primary);
        monitors
            .iter()
            .map(|m| {
                // Tauri reports macOS displays in points times their own scale; undo that to get one shared space
                let (div, unit) = if cfg!(target_os = "macos") { (m.scale_factor(), 1.0) } else { (1.0, m.scale_factor()) };
                let rect = |p: tauri::PhysicalPosition<i32>, s: tauri::PhysicalSize<u32>| Rect {
                    x: f64::from(p.x) / div,
                    y: f64::from(p.y) / div,
                    width: f64::from(s.width) / div,
                    height: f64::from(s.height) / div,
                };
                Display {
                    name: m.name().cloned().unwrap_or_default(),
                    bounds: rect(*m.position(), *m.size()),
                    work_area: rect(m.work_area().position, m.work_area().size),
                    unit,
                }
            })
            .collect()
    }

    fn show(&mut self, at: (f64, f64)) {
        self.on_main(move |app| {
            let win = match app.get_webview_window(LABEL) {
                Some(w) => w,
                None => create(app).map_err(|e| format!("could not create the window: {e}"))?,
            };
            native::show(&win, at)
        });
    }

    fn hide(&mut self) {
        self.on_main(|app| app.get_webview_window(LABEL).map_or(Ok(()), |win| native::hide(&win)));
    }
}

/// Created hidden, at the first match. Main thread only.
fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let win = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("overlay.html".into()))
        .title("Juke APM Overlay")
        .inner_size(WIDTH, HEIGHT)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .closable(false)
        .focused(false)
        .focusable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        // It is never the active window, and must keep counting all the same
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(|url| is_app_url(url.scheme(), url.host_str()))
        .build()?;
    win.set_ignore_cursor_events(true)?;
    #[cfg(target_os = "macos")]
    native::promote(&win)?;
    Ok(win)
}

#[cfg(target_os = "macos")]
mod native {
    use tauri::{LogicalPosition, Manager, WebviewWindow};
    use tauri_nspanel::{tauri_panel, CollectionBehavior, ManagerExt, StyleMask, WebviewWindowExt};

    use super::{log, LABEL};

    /// kCGScreenSaverWindowLevel (1000) + 1. In full screen the game draws at 1000; on the same level the window
    /// that came forward last wins, and the game would cover the overlay each time it does.
    const LEVEL: i64 = 1001;

    tauri_panel! {
        panel!(OverlayPanel {
            config: {
                can_become_key_window: false,
                can_become_main_window: false,
                is_floating_panel: true,
                hides_on_deactivate: false,
                works_when_modal: true
            }
        })
    }

    /// Turns the window into a non-activating NSPanel. A plain window stays below the game and does not appear in
    /// full-screen spaces at all.
    pub fn promote(win: &WebviewWindow) -> tauri::Result<()> {
        let panel = win.to_panel::<OverlayPanel>()?;
        panel.set_level(LEVEL);
        if let Err(e) = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into()) {
            log(format!("overlay: could not make the panel non-activating: {e:?}"));
        }
        panel.set_collection_behavior(
            CollectionBehavior::new().can_join_all_spaces().full_screen_auxiliary().stationary().ignores_cycle().into(),
        );
        panel.set_floating_panel(true);
        panel.set_hides_on_deactivate(false);
        panel.set_has_shadow(false);
        panel.set_ignores_mouse_events(true);
        Ok(())
    }

    pub fn show(win: &WebviewWindow, (x, y): (f64, f64)) -> Result<(), String> {
        win.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        let panel = win.app_handle().get_webview_panel(LABEL).map_err(|e| format!("no panel: {e:?}"))?;
        // Given again each time: hiding and showing may drop it
        panel.set_level(LEVEL);
        panel.set_ignores_mouse_events(true);
        // Comes up without activating the app, so the game keeps the focus
        panel.order_front_regardless();
        Ok(())
    }

    pub fn hide(win: &WebviewWindow) -> Result<(), String> {
        let panel = win.app_handle().get_webview_panel(LABEL).map_err(|e| format!("no panel: {e:?}"))?;
        panel.hide();
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod native {
    use std::ffi::c_void;

    use tauri::WebviewWindow;

    use super::{HEIGHT, WIDTH};

    extern "C" {
        fn juke_overlay_show(hwnd: *mut c_void, x: i32, y: i32, width: f64, height: f64);
        fn juke_overlay_hide(hwnd: *mut c_void);
    }

    /// See native/shim.c for why this does not go through Tauri.
    pub fn show(win: &WebviewWindow, (x, y): (f64, f64)) -> Result<(), String> {
        let hwnd = win.hwnd().map_err(|e| e.to_string())?;
        unsafe { juke_overlay_show(hwnd.0, x.round() as i32, y.round() as i32, WIDTH, HEIGHT) };
        Ok(())
    }

    pub fn hide(win: &WebviewWindow) -> Result<(), String> {
        let hwnd = win.hwnd().map_err(|e| e.to_string())?;
        unsafe { juke_overlay_hide(hwnd.0) };
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    // ── same cases as src/main/overlay/visibility.test.ts ──

    const ON: OverlayInputs = OverlayInputs { enabled: true, running: true, focus_known: true, focus_is_lol: true };

    #[test]
    fn setting_on_match_running_game_in_front_is_visible() {
        assert!(ON.should_show());
    }

    #[test]
    fn setting_off_or_match_not_running_is_hidden() {
        assert!(!OverlayInputs { enabled: false, ..ON }.should_show());
        assert!(!OverlayInputs { running: false, ..ON }.should_show());
    }

    #[test]
    fn another_app_in_front_hides_it_an_unknown_one_does_not() {
        assert!(!OverlayInputs { focus_is_lol: false, ..ON }.should_show());
        assert!(OverlayInputs { focus_known: false, focus_is_lol: false, ..ON }.should_show());
    }

    #[test]
    fn show_applies_at_once() {
        assert_eq!(VisibilityGate::default().set(true, false, 0.0), Some(true));
    }

    #[test]
    fn a_short_focus_loss_does_not_flicker() {
        let mut g = VisibilityGate::default();
        g.set(true, false, 0.0);
        assert_eq!(g.set(false, false, 0.0), None);
        assert_eq!(g.poll(HIDE_GRACE_MS - 100.0), None);
        assert_eq!(g.set(true, false, HIDE_GRACE_MS - 100.0), Some(true));
        assert_eq!(g.poll(HIDE_GRACE_MS * 3.0), None);
    }

    #[test]
    fn a_real_focus_loss_hides_once_after_the_grace_time() {
        let mut g = VisibilityGate::default();
        g.set(true, false, 0.0);
        g.set(false, false, 0.0);
        g.set(false, false, 1_000.0); // does not start the wait again
        assert_eq!(g.poll(HIDE_GRACE_MS), Some(false));
        assert_eq!(g.poll(HIDE_GRACE_MS * 2.0), None);
    }

    #[test]
    fn immediate_hides_without_waiting_and_cancels_the_pending_hide() {
        let mut g = VisibilityGate::default();
        g.set(true, false, 0.0);
        g.set(false, false, 0.0);
        assert_eq!(g.set(false, true, 10.0), Some(false));
        assert_eq!(g.poll(HIDE_GRACE_MS * 2.0), None);
    }

    // ── same cases as src/main/overlay/window.test.ts ──

    fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
        Rect { x, y, width, height }
    }

    fn display(name: &str, x: f64) -> Display {
        let r = rect(x, 0.0, 1920.0, 1080.0);
        Display { name: name.into(), bounds: r, work_area: r, unit: 1.0 }
    }

    #[derive(Debug, PartialEq)]
    enum Call {
        Show(f64),
        Hide,
    }

    /// Main display on the left, second display to its right.
    #[derive(Default)]
    struct FakeStage<'a> {
        game: Option<Rect>,
        looks: u32,
        calls: Vec<Call>,
        on_look: Option<&'a dyn Fn()>,
    }

    impl Stage for FakeStage<'_> {
        fn game_window(&mut self) -> Option<Rect> {
            self.looks += 1;
            if let Some(f) = self.on_look {
                f();
            }
            self.game
        }
        fn displays(&mut self) -> Vec<Display> {
            vec![display("main", 0.0), display("second", 1920.0)]
        }
        fn show(&mut self, at: (f64, f64)) {
            assert_eq!(at.1, MARGIN);
            self.calls.push(Call::Show(at.0));
        }
        fn hide(&mut self) {
            self.calls.push(Call::Hide);
        }
    }

    const ON_MAIN: Rect = Rect { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
    const ON_SECOND: Rect = Rect { x: 1920.0, y: 0.0, width: 1920.0, height: 1080.0 };

    fn at(display_x: f64) -> Call {
        Call::Show(display_x + 1920.0 - WIDTH - 12.0)
    }

    #[test]
    fn shows_in_the_top_right_corner_of_the_primary_display_when_the_game_is_not_found() {
        let (mut ov, mut s) = (Overlay::default(), FakeStage::default());
        ov.step(&|| ON, &mut s, 0.0);
        assert!(ov.is_visible());
        assert_eq!(s.calls, [at(0.0)]);
    }

    #[test]
    fn hide_and_show_again_looks_for_the_game_again() {
        let (mut ov, mut s) = (Overlay::default(), FakeStage::default());
        ov.step(&|| ON, &mut s, 0.0);
        ov.step(&|| OverlayInputs { enabled: false, ..ON }, &mut s, 250.0);
        ov.step(&|| ON, &mut s, 500.0);
        assert_eq!(s.calls, [at(0.0), Call::Hide, at(0.0)]);
        assert_eq!(s.looks, 2);
    }

    #[test]
    fn goes_to_the_games_display_follows_the_game_and_remembers_it_when_the_lookup_fails() {
        let (mut ov, mut s) = (Overlay::default(), FakeStage { game: Some(ON_SECOND), ..Default::default() });
        ov.step(&|| ON, &mut s, 0.0);
        assert_eq!(s.calls, [at(1920.0)]);
        ov.step(&|| ON, &mut s, 250.0);
        assert_eq!(s.looks, 1, "looks again only after RELOCATE_MS");
        s.game = None; // not found this time: stay
        ov.step(&|| ON, &mut s, RELOCATE_MS);
        assert_eq!(s.calls.len(), 1);
        s.game = Some(ON_MAIN);
        ov.step(&|| ON, &mut s, RELOCATE_MS * 2.0);
        assert_eq!(s.calls[1..], [at(0.0)]);
        s.game = Some(ON_SECOND);
        ov.step(&|| ON, &mut s, RELOCATE_MS * 3.0);
        ov.step(&|| OverlayInputs { running: false, ..ON }, &mut s, RELOCATE_MS * 3.0 + 250.0);
        s.game = None;
        ov.step(&|| ON, &mut s, RELOCATE_MS * 3.0 + 500.0);
        assert_eq!(s.calls[2..], [at(1920.0), Call::Hide, at(1920.0)]);
    }

    #[test]
    fn stays_hidden_when_it_is_turned_off_while_the_game_window_is_being_looked_up() {
        let enabled = Cell::new(true);
        let off = || enabled.set(false);
        let mut s = FakeStage { game: Some(ON_SECOND), on_look: Some(&off), ..Default::default() };
        let mut ov = Overlay::default();
        let inputs = || OverlayInputs { enabled: enabled.get(), ..ON };
        ov.step(&inputs, &mut s, 0.0);
        ov.step(&inputs, &mut s, 250.0);
        assert!(!ov.is_visible());
        assert!(s.calls.is_empty());
    }

    #[test]
    fn a_focus_loss_hides_it_after_the_grace_time() {
        let (mut ov, mut s) = (Overlay::default(), FakeStage::default());
        ov.step(&|| ON, &mut s, 0.0);
        let away = || OverlayInputs { focus_is_lol: false, ..ON };
        ov.step(&away, &mut s, 250.0);
        ov.step(&away, &mut s, 1_500.0);
        assert!(ov.is_visible());
        ov.step(&away, &mut s, 1_750.0);
        assert_eq!(s.calls[1..], [Call::Hide]);
    }

    #[test]
    fn finds_the_display_also_left_of_or_above_the_main_one() {
        let displays = [display("main", 0.0), display("left", -1920.0)];
        assert_eq!(display_of(rect(-1920.0, -200.0, 1920.0, 1080.0), &displays).unwrap().name, "left");
        assert_eq!(display_of(rect(-100.0, 0.0, 1920.0, 1080.0), &displays).unwrap().name, "main");
        assert_eq!(display_of(rect(-5000.0, 0.0, 10.0, 10.0), &displays).unwrap().name, "left", "off screen: the closest");
        assert!(display_of(ON_MAIN, &[]).is_none());
    }

    #[test]
    fn the_corner_respects_the_work_area_and_the_scale() {
        let d = Display { name: String::new(), bounds: rect(0.0, 0.0, 3840.0, 2160.0), work_area: rect(0.0, 40.0, 3840.0, 2080.0), unit: 2.0 };
        assert_eq!(corner(&d), (3840.0 - 2.0 * (WIDTH + 12.0), 40.0 + 24.0));
    }

    #[test]
    fn the_window_lookup_answers() {
        // Usually no game runs here; it only must not crash or report an empty window
        if let Some(r) = find_game_window() {
            assert!(r.width > 0.0 && r.height > 0.0);
        }
    }
}
