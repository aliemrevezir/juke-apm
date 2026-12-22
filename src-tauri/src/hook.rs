//! Global key/mouse capture: libuiohook (C, linked statically) over FFI. Same contract as
//! `src/main/input/hook.ts`: keydown / keyup / mousedown with libuiohook's own key codes, which are the
//! numbers in `src/shared/keycodes.json`. Events go straight into the Rust core, never over IPC.
//!
//! Threads: `hook_run()` runs its own CFRunLoop (macOS) / GetMessage loop (Windows) on a thread of its own;
//! the main thread stays in Tauri's event loop. On macOS libuiohook waits on the main thread for key
//! translation, so nothing slow may ever run there.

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
static THREAD_ALIVE: AtomicBool = AtomicBool::new(false);
static EVENT_COUNT: AtomicU64 = AtomicU64::new(0);
/// The system dialog is opened at most once per run, as in the Electron build.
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

/// Starts listening. Idempotent. Never calls `hook_run()` without permission, because libuiohook would open
/// the system dialog by itself every time.
pub fn start() -> Value {
    if THREAD_ALIVE.swap(true, Ordering::SeqCst) {
        return status();
    }
    if !trusted() {
        THREAD_ALIVE.store(false, Ordering::SeqCst);
        // Open the system dialog once: macOS adds the app to the Accessibility list, the user only flips
        // the switch (same as isTrustedAccessibilityClient(true) in the Electron build).
        #[cfg(target_os = "macos")]
        if !PROMPTED.swap(true, Ordering::SeqCst) {
            log("hook: no Accessibility permission, opening the system dialog once");
            unsafe { juke_ax_prompt() };
        }
        set_status(Status::NoPermission);
        return status();
    }
    let spawned = std::thread::Builder::new().name("uiohook".into()).spawn(|| {
        let rc = unsafe { hook_run() };
        THREAD_ALIVE.store(false, Ordering::SeqCst);
        if rc == 0 {
            log("hook: stopped");
            set_status(Status::Stopped);
        } else {
            log(format!("hook: hook_run failed rc={rc:#x}"));
            set_status(Status::Error(format!("libuiohook error {rc:#x}")));
        }
    });
    match spawned {
        Ok(_) => {
            let seen = EVENT_COUNT.load(Ordering::Relaxed) > 0;
            log(format!("hook: started (accessibility trusted, events seen before: {seen})"));
            set_status(Status::Running { events_seen: seen });
        }
        Err(e) => {
            THREAD_ALIVE.store(false, Ordering::SeqCst);
            set_status(Status::Error(format!("could not start the hook thread: {e}")));
        }
    }
    status()
}

pub fn stop() {
    if THREAD_ALIVE.load(Ordering::SeqCst) {
        let rc = unsafe { hook_stop() };
        if rc != 0 {
            log(format!("hook: hook_stop rc={rc:#x}"));
        }
    }
}

/// Stop, wait for the hook thread to end (at most 2 s), start again. Blocking: call off the main thread.
pub fn restart() -> Value {
    stop();
    for _ in 0..40 {
        if !THREAD_ALIVE.load(Ordering::SeqCst) {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    start()
}

/// An event arrived, so permission certainly works: correct the status (`noteEventSeen`).
fn note_event_seen() {
    let needs = matches!(*STATUS.lock().unwrap(), Status::NoPermission | Status::Running { events_seen: false });
    if needs {
        log("hook: first event seen, permission works");
        set_status(Status::Running { events_seen: true });
    }
}

#[no_mangle]
pub extern "C" fn juke_on_event(kind: i32, code: u16) {
    let Some(sink) = SINK.get() else { return };
    match kind {
        KIND_ENABLED => log("hook: event tap enabled"),
        KIND_DISABLED => log("hook: event tap disabled"),
        KIND_KEYDOWN => {
            EVENT_COUNT.fetch_add(1, Ordering::Relaxed);
            if !CONFIRMED.load(Ordering::Relaxed) {
                note_event_seen();
            }
            sink.key_down(u32::from(code), now_ms());
        }
        KIND_KEYUP => sink.key_up(u32::from(code)),
        KIND_MOUSEDOWN => {
            EVENT_COUNT.fetch_add(1, Ordering::Relaxed);
            if !CONFIRMED.load(Ordering::Relaxed) {
                note_event_seen();
            }
            sink.mouse_down(u32::from(code), now_ms());
        }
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
