//! Global key/mouse capture: libuiohook (C, linked statically) over FFI. Same contract as
//! `src/main/input/hook.ts`: keydown / keyup / mousedown with libuiohook's own key codes, which are the
//! numbers in `src/shared/keycodes.json`. Events go straight into the Rust core, never over IPC.
//!
//! Threads: `hook_run()` runs its own CFRunLoop (macOS) / GetMessage loop (Windows) on a thread of its own;
//! the main thread stays in Tauri's event loop. On macOS libuiohook waits on the main thread for key
//! translation, so nothing slow may ever run there.
//!
//! The native hook is started once and stays up until the app quits; `start` and `stop` only decide whether
//! its events are passed on. Cycling it between matches froze the Electron app on macOS (juke-apm PR 9).

use std::ffi::{c_char, CStr};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use crate::jsfmt::now_ms;
use crate::log::log;

extern "C" {
    fn hook_run() -> i32;
    fn hook_stop() -> i32;
    fn juke_hook_install();
    fn juke_ax_trusted() -> i32;
}

#[cfg(target_os = "macos")]
extern "C" {
    fn juke_ax_prompt() -> i32;
}

const KIND_ENABLED: i32 = 0;
const KIND_KEYDOWN: i32 = 1;
const KIND_KEYUP: i32 = 2;
const KIND_MOUSEDOWN: i32 = 3;
const KIND_DISABLED: i32 = 4;

/// Where input and status changes go. Set once at start-up.
pub trait Sink: Send + Sync {
    fn key_down(&self, code: u32, t: f64);
    fn key_up(&self, code: u32);
    fn mouse_down(&self, button: u32, t: f64);
    fn status_changed(&self, status: Value);
}

static SINK: OnceLock<Box<dyn Sink>> = OnceLock::new();
/// Serializes start / stop / restart / shutdown, which come from several threads.
static CONTROL: Mutex<()> = Mutex::new(());
/// The native hook thread is up
static THREAD_ALIVE: AtomicBool = AtomicBool::new(false);
/// Events are passed on
static LISTENING: AtomicBool = AtomicBool::new(false);
/// Any event arrived since the native hook came up, passed on or not: proves that the permission works
static NATIVE_SEEN: AtomicBool = AtomicBool::new(false);
static EVENT_COUNT: AtomicU64 = AtomicU64::new(0);
/// The system dialog is opened at most once per run, as in the Electron build.
#[cfg(target_os = "macos")]
static PROMPTED: AtomicBool = AtomicBool::new(false);
static STATUS: Mutex<Status> = Mutex::new(Status::Stopped);
/// True while the status is "running, events seen": lets the event path skip the status lock.
static CONFIRMED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, PartialEq)]
enum Status {
    Running { events_seen: bool },
    Stopped,
    NoPermission,
    Error(String),
}

impl Status {
    /// `HookStatus` from `src/shared/types.ts`
    fn to_json(&self) -> Value {
        match self {
            Status::Running { events_seen } => json!({ "state": "running", "eventsSeen": events_seen }),
            Status::Stopped => json!({ "state": "stopped" }),
            Status::NoPermission => json!({ "state": "no-permission", "code": "need-accessibility" }),
            Status::Error(message) => json!({ "state": "error", "message": message }),
        }
    }
}

pub fn init(sink: Box<dyn Sink>) {
    if SINK.set(sink).is_ok() {
        unsafe { juke_hook_install() };
    }
}

pub fn status() -> Value {
    STATUS.lock().unwrap().to_json()
}

pub fn event_count() -> u64 {
    EVENT_COUNT.load(Ordering::Relaxed)
}

fn set_status(s: Status) {
    let changed = {
        let mut cur = STATUS.lock().unwrap();
        let changed = *cur != s;
        *cur = s.clone();
        CONFIRMED.store(matches!(s, Status::Running { events_seen: true }), Ordering::SeqCst);
        changed
    };
    if changed {
        if let Some(sink) = SINK.get() {
            sink.status_changed(s.to_json());
        }
    }
}

/// macOS: Accessibility permission, checked without opening a dialog. Always true on Windows.
pub fn trusted() -> bool {
    unsafe { juke_ax_trusted() != 0 }
}

/// Passes events on, starting the native hook the first time. Idempotent. Never calls `hook_run()` without
/// permission, because libuiohook would open the system dialog by itself every time.
pub fn start() -> Value {
    let _control = CONTROL.lock().unwrap();
    start_locked()
}

fn start_locked() -> Value {
    if THREAD_ALIVE.load(Ordering::SeqCst) {
        if !LISTENING.swap(true, Ordering::SeqCst) {
            log("hook: listening");
            set_status(if trusted() { Status::Running { events_seen: NATIVE_SEEN.load(Ordering::SeqCst) } } else { Status::NoPermission });
        }
        return status();
    }
    if !trusted() {
        prompt_once();
        set_status(Status::NoPermission);
        return status();
    }
    // Everything is set before the thread starts, so a hook that fails at once has the last word
    NATIVE_SEEN.store(false, Ordering::SeqCst);
    THREAD_ALIVE.store(true, Ordering::SeqCst);
    LISTENING.store(true, Ordering::SeqCst);
    log("hook: starting (accessibility trusted)");
    set_status(Status::Running { events_seen: false });
    let spawned = std::thread::Builder::new().name("uiohook".into()).spawn(|| {
        let rc = unsafe { hook_run() };
        LISTENING.store(false, Ordering::SeqCst);
        THREAD_ALIVE.store(false, Ordering::SeqCst);
        if rc == 0 {
            log("hook: native hook ended");
            set_status(Status::Stopped);
        } else {
            log(format!("hook: hook_run failed rc={rc:#x}"));
            set_status(Status::Error(format!("libuiohook error {rc:#x}")));
        }
    });
    if let Err(e) = spawned {
        LISTENING.store(false, Ordering::SeqCst);
        THREAD_ALIVE.store(false, Ordering::SeqCst);
        set_status(Status::Error(format!("could not start the hook thread: {e}")));
    }
    status()
}

/// Stops passing events on. The native hook stays up, see the module comment. A missing permission is reported
/// here too: otherwise someone who listens only during matches would first hear of it when a match starts.
pub fn stop() {
    let _control = CONTROL.lock().unwrap();
    pause_locked();
    if refresh_idle_status(trusted(), NATIVE_SEEN.load(Ordering::SeqCst)) == Some(Status::NoPermission) {
        prompt_once();
    }
}

fn refresh_idle_status(trusted: bool, seen: bool) -> Option<Status> {
    // A statement of its own: `set_status` takes the same lock
    let current = STATUS.lock().unwrap().clone();
    let next = idle_status(&current, trusted, seen);
    if let Some(status) = &next {
        set_status(status.clone());
    }
    next
}

/// The status to change to while nothing is listening, if any. `seen`: input arrived, so the permission works,
/// whatever the system says.
fn idle_status(current: &Status, trusted: bool, seen: bool) -> Option<Status> {
    match (current, trusted || seen) {
        (Status::NoPermission, true) => Some(Status::Stopped),
        (Status::Stopped, false) => Some(Status::NoPermission),
        _ => None,
    }
}

/// Opens the system dialog once: macOS adds the app to the Accessibility list, the user only flips the switch
/// (same as isTrustedAccessibilityClient(true) in the Electron build).
fn prompt_once() {
    #[cfg(target_os = "macos")]
    if !PROMPTED.swap(true, Ordering::SeqCst) {
        log("hook: no Accessibility permission, opening the system dialog once");
        unsafe { juke_ax_prompt() };
    }
}

fn pause_locked() {
    if LISTENING.swap(false, Ordering::SeqCst) {
        log("hook: not listening");
        set_status(Status::Stopped);
    }
}

fn stop_native() {
    if THREAD_ALIVE.load(Ordering::SeqCst) {
        let rc = unsafe { hook_stop() };
        if rc != 0 {
            log(format!("hook: hook_stop rc={rc:#x}"));
        }
    }
}

/// "Restart listener" button, used after granting a permission. The native hook is cycled only when it has
/// delivered nothing so far; a hook that works is left alone. Blocking (at most 2 s): call off the main thread.
pub fn restart() -> Value {
    let _control = CONTROL.lock().unwrap();
    pause_locked();
    if THREAD_ALIVE.load(Ordering::SeqCst) && !NATIVE_SEEN.load(Ordering::SeqCst) {
        stop_native();
        for _ in 0..40 {
            if !THREAD_ALIVE.load(Ordering::SeqCst) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    start_locked()
}

/// The app is quitting: take the native hook down.
pub fn shutdown() {
    LISTENING.store(false, Ordering::SeqCst);
    stop_native();
}

/// An event arrived, so permission certainly works: correct the status (`noteEventSeen`).
fn note_event_seen() {
    let needs = matches!(*STATUS.lock().unwrap(), Status::NoPermission | Status::Running { events_seen: false });
    if needs {
        log("hook: first event seen, permission works");
        set_status(Status::Running { events_seen: true });
    }
}

/// A key press or click arrived. False when it must be ignored because nothing is listening.
fn accept() -> bool {
    NATIVE_SEEN.store(true, Ordering::Relaxed);
    if !LISTENING.load(Ordering::Relaxed) {
        return false;
    }
    EVENT_COUNT.fetch_add(1, Ordering::Relaxed);
    if !CONFIRMED.load(Ordering::Relaxed) {
        note_event_seen();
    }
    true
}

#[no_mangle]
pub extern "C" fn juke_on_event(kind: i32, code: u16) {
    let Some(sink) = SINK.get() else { return };
    match kind {
        KIND_ENABLED => log("hook: event tap enabled"),
        KIND_DISABLED => log("hook: event tap disabled"),
        KIND_KEYDOWN if accept() => sink.key_down(u32::from(code), now_ms()),
        KIND_KEYUP if LISTENING.load(Ordering::Relaxed) => sink.key_up(u32::from(code)),
        KIND_MOUSEDOWN if accept() => sink.mouse_down(u32::from(code), now_ms()),
        _ => {}
    }
}

/// libuiohook's log lines (warnings and errors only; the threshold is set in native/shim.c).
///
/// # Safety
/// `msg` is a NUL-terminated string owned by the C caller for the duration of the call.
#[no_mangle]
pub unsafe extern "C" fn juke_on_log(level: u32, msg: *const c_char) {
    if msg.is_null() {
        return;
    }
    let text = CStr::from_ptr(msg).to_string_lossy();
    log(format!("libuiohook[{level}]: {}", text.trim_end()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_idle_status_changes_and_changes_back() {
        // On a thread of its own, so that a deadlock fails the test instead of hanging it
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            set_status(Status::Stopped);
            let missing = (refresh_idle_status(false, false), status()["state"].clone());
            let granted = (refresh_idle_status(true, false), status()["state"].clone());
            tx.send((missing, granted)).unwrap();
        });
        let (missing, granted) = rx.recv_timeout(Duration::from_secs(5)).expect("deadlock");
        assert_eq!(missing, (Some(Status::NoPermission), json!("no-permission")));
        assert_eq!(granted, (Some(Status::Stopped), json!("stopped")));
    }

    #[test]
    fn a_missing_permission_shows_while_nothing_is_listening() {
        let running = Status::Running { events_seen: true };
        assert_eq!(idle_status(&Status::Stopped, false, false), Some(Status::NoPermission));
        assert_eq!(idle_status(&Status::NoPermission, true, false), Some(Status::Stopped), "granted since");
        assert_eq!(idle_status(&Status::NoPermission, false, true), Some(Status::Stopped), "input arrived");
        assert_eq!(idle_status(&Status::Stopped, true, false), None);
        assert_eq!(idle_status(&Status::NoPermission, false, false), None);
        assert_eq!(idle_status(&Status::Error("x".into()), true, false), None);
        assert_eq!(idle_status(&running, true, true), None);
    }
}
