# Tauri build: feature parity with the Electron app

State after phase 6 of the migration. Every feature of the Electron app has a counterpart in `src-tauri/`; what is
still open is listed below the tables.

"Tested" says how: **unit** (Rust or vitest cases, mostly the same ones as the Electron code), **app** (checked in a
signed test build on macOS, with a simulated match).

## App and system

| Feature | Where | Tested |
| --- | --- | --- |
| Global key and mouse capture, permission check, one system prompt | `hook.rs`, `native/` | app |
| Open the macOS privacy panes | `commands.rs` | code only |
| Focus filter (only count while the game is in front) | `focus.rs`, `core.rs` | unit, app |
| Live Client poller, match start and end, reconnect grace | `game.rs`, `liveclient.rs` | unit, app |
| Result from the game's client, retries, backfill | `lcu/` | unit |
| Automatic and manual sessions, minimum length | `core.rs` | unit, app |
| Metrics engine, same numbers as TypeScript | `engine.rs` | unit (shared fixtures) |
| Match and settings files, same format and folder | `store.rs`, `paths.rs` | unit |
| Copy of the old `lol-apm-cpc` data | `migrate.rs` | unit (temporary folders) |
| Log file and the line every five minutes | `log.rs`, `commands.rs` | app |
| Overlay on the game's display, click-through, never focused | `overlay.rs` | unit, app |
| Overlay shortcut | `hotkey.rs` | unit; registered in the app, not pressed |
| Tray icon, tooltip, menu | `tray.rs` | unit; menu not clicked |
| Main window, close to tray, navigation blocked | `window.rs` | unit, app |
| Single instance, `--hidden`, Dock icon | `main.rs`, `startup.rs` | unit, app |
| Launch at login | `startup.rs` | code only |
| Quit saves the open session, then sends what is pending | `main.rs`, `core.rs` | unit |
| Update check, download and notes links | `update.rs`, `online.rs` | unit, one real request to GitHub |
| Usage statistics, with `runtime: "tauri"` | `analytics.rs`, `core.rs` | unit |
| CSV export | `src/renderer/bridge/tauri.ts`, `export.rs` | unit; dialog not used yet |
| Share card | `src/renderer/bridge/tauri.ts`, `export.rs` | unit; dialog not used yet |
| Hook doctor (`npm run tauri:doctor`) | `doctor.rs` | run on macOS |

New in the Tauri build: the open session is written to disk every 30 seconds and recovered after a crash.

## Different on purpose

- Usage statistics, automatic update checks and the `lol-apm-cpc` copy only run in the released app: packaged, with
  the release identifier, not from cargo's `target` folder and without `JUKE_APM_DATA_DIR`. There is no
  `JUKE_ANALYTICS=1` override.
- The hook doctor prints counts, not key codes.
- The `lol-apm-cpc` copy skips symbolic links, which Chromium leaves behind for its running process.

## Still open

Before the cut-over (phase 7):

1. Packaging: signing, the dmg and the Windows installer are still made for Electron only (`bundle.active` is off).
2. Windows: nothing of the Tauri build has been run there yet.
3. The Windows installer has to remove the Electron version and its login item, or users end up with both.
4. Installing over the Electron app on macOS: does the Accessibility permission carry over?

To check by hand on macOS:

5. A real match from start to end: overlay, counting, saved record, result.
6. The overlay shortcut, the tray menu, launch at login, the privacy pane buttons.
7. Saving a CSV and a share card, and the card next to one from the Electron build.
8. Update banner and usage statistics in a released build. Test builds have both switched off.

Optional: removing the Chromium cache folders that the Electron app leaves in the data folder (decision D5).
