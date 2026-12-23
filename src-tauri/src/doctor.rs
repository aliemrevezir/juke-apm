//! `juke-apm --doctor`: is global input allowed, and do events arrive? Twin of `scripts/hook-doctor.cjs`.
//! Prints counts only, never which key was pressed.
//!
//! macOS checks the permission of the program that starts it, so from a terminal this answers for the terminal.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde_json::Value;

use crate::hook;

pub const FLAG: &str = "--doctor";
const LISTEN: Duration = Duration::from_secs(8);

static KEYS: AtomicU64 = AtomicU64::new(0);
static CLICKS: AtomicU64 = AtomicU64::new(0);

struct Counter;

impl hook::Sink for Counter {
    fn key_down(&self, _code: u32, _t: f64) {
        KEYS.fetch_add(1, Ordering::Relaxed);
    }
    fn key_up(&self, _code: u32) {}
    fn mouse_down(&self, _button: u32, _t: f64) {
        CLICKS.fetch_add(1, Ordering::Relaxed);
    }
    fn status_changed(&self, _status: Value) {}
}

/// Returns the exit code: 0 when events arrived, else 1.
pub fn run() -> i32 {
    println!("accessibility trusted = {}", hook::trusted());
    hook::init(Box::new(Counter));
    let status = hook::start();
    if status["state"] != "running" {
        println!("hook not started: {status}");
        println!("Allow the app under System Settings > Privacy & Security > Accessibility, then try again.");
        return 1;
    }
    println!("hook started, listening for {} seconds: press keys and click", LISTEN.as_secs());
    wait(LISTEN);
    let status = hook::status();
    hook::shutdown();
    let (keys, clicks) = (KEYS.load(Ordering::Relaxed), CLICKS.load(Ordering::Relaxed));
    println!("status = {status}");
    println!("events: {} ({keys} keys, {clicks} clicks)", keys + clicks);
    i32::from(keys + clicks == 0)
}

/// libuiohook hands key translation to the main thread, so its run loop has to turn meanwhile.
#[cfg(target_os = "macos")]
fn wait(time: Duration) {
    use std::ffi::c_void;
    extern "C" {
        static kCFRunLoopDefaultMode: *const c_void;
        fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source: u8) -> i32;
    }
    let end = std::time::Instant::now() + time;
    while let Some(left) = end.checked_duration_since(std::time::Instant::now()).filter(|d| !d.is_zero()) {
        unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, left.as_secs_f64().min(0.1), 0) };
        // Returns at once while the loop has nothing to wait for
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[cfg(not(target_os = "macos"))]
fn wait(time: Duration) {
    std::thread::sleep(time);
}
