//! The background threads around the game: Live Client poller, focus watcher and result look-ups. All logic
//! is in `liveclient`, `focus`, `core` and `lcu`; this file only supplies the clock, the I/O and the UI events.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::commands::emit_outs;
use crate::core::{Core, Out};
use crate::focus::{self, FocusWatcher};
use crate::jsfmt::now_ms;
use crate::lcu::resolver::{LocalClient, ResultResolver};
use crate::log::log;
use crate::http;

const POLL: Duration = Duration::from_secs(1);

pub fn spawn(app: &AppHandle) {
    every(app, "live-client", POLL, |app, core| {
        let answer = http::fetch_all_game_data();
        emit_outs(app, core, core.polled(answer, now_ms()));
    });

    let mut watcher = FocusWatcher::new();
    let mut last = None;
    every(app, "focus", Duration::from_millis(focus::POLL_MS), move |app, core| {
        let Some(state) = watcher.observe(focus::read_front_app()) else { return };
        // Only whether the game is in front, never which other application is
        if last.replace((state.known, state.is_lol)) != Some((state.known, state.is_lol)) {
            log(format!("focus: known={} lolInFront={}", state.known, state.is_lol));
        }
        emit_outs(app, core, core.focus_changed(state));
    });

    app.state::<ResultResolver>().backfill(&app.state::<Arc<Core>>().store, now_ms());
    every(app, "results", POLL, |app, core| {
        let resolver = app.state::<ResultResolver>();
        for id in resolver.due(now_ms()) {
            let Some(done) = resolver.attempt(&id, now_ms(), &core.store, &LocalClient) else { continue };
            let name = match done.summary["champion"].as_str() {
                Some(champion) => json!(champion),
                None => json!({ "key": "toast.match" }),
            };
            let result: Value = json!({ "key": if done.result == "Win" { "common.win" } else { "common.loss" } });
            let toast = Out::Toast { kind: "ok", key: "toast.resultFilled", params: json!({ "name": name, "result": result }) };
            emit_outs(app, core, vec![Out::MatchesChanged, toast]);
        }
    });
}

/// Runs `step` on a thread of its own, once per `interval` (later when a step takes longer).
fn every(app: &AppHandle, name: &str, interval: Duration, mut step: impl FnMut(&AppHandle, &Core) + Send + 'static) {
    let app = app.clone();
    std::thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            let core = app.state::<Arc<Core>>().inner().clone();
            loop {
                let began = Instant::now();
                step(&app, &core);
                std::thread::sleep(interval.saturating_sub(began.elapsed()));
            }
        })
        .expect("background thread");
}
