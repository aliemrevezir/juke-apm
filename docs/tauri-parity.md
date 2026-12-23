# Tauri build: feature parity with the Electron app

The Electron code left the repository after the 0.3.0 release and is last in the tag `v0.3.0`. Every feature of the Electron app has a counterpart in `src-tauri/`; what is
still open is listed below the tables.

"Tested" says how: **unit** (Rust or vitest cases, mostly the same ones as the Electron code), **app** (checked in a
signed test build on macOS, with a simulated and one real match).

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
| Open with the LoL client (new, not in Electron) | `client_watch.rs` | unit; CI with a stand-in for the client |
| Quit saves the open session, then sends what is pending | `main.rs`, `core.rs` | unit |
| Update check, download and notes links | `update.rs`, `online.rs` | unit, one real request to GitHub |
| Usage statistics, with `runtime: "tauri"` | `analytics.rs`, `core.rs` | unit |
| CSV export | `src/renderer/bridge/tauri.ts`, `export.rs` | unit; dialog not used yet |
| Share card | `src/renderer/bridge/tauri.ts`, `export.rs` | unit; dialog not used yet |
| Hook doctor (`npm run doctor`) | `doctor.rs` | run on macOS |

New in the Tauri build: the open session is written to disk every 30 seconds and recovered after a crash.

## Different on purpose

- Usage statistics, automatic update checks and the `lol-apm-cpc` copy only run in the released app: packaged, with
  the release identifier, not from cargo's `target` folder and without `JUKE_APM_DATA_DIR`. There is no
  `JUKE_ANALYTICS=1` override.
- The hook doctor prints counts, not key codes.
- The `lol-apm-cpc` copy skips symbolic links, which Chromium leaves behind for its running process.

## Different from the Electron app

New installations do not listen outside matches (`listenAlways` is off). Anyone with data from an earlier version keeps
what they had, also without a saved setting. A missing macOS permission is now reported while nothing is listening, not
only when a match starts.

## First real match

Both apps recorded the same 20-minute match side by side on macOS. Clicks: 1882 (Tauri) and 1881 (Electron). Keys: the
same for every key except the modifiers, which only the Electron app was set to count. The overlay stayed on the
game's display and followed every switch to another app and back.

## Packaging

| Command | Result |
| --- | --- |
| `npm run package` | `release/Juke-APM-mac-arm64.dmg`, signed with the release certificate: 2.0 MB (Electron 0.2.0: 89 MB) |
| `npm run package:win` | `release/Juke-APM-Setup-win-x64.exe`, on Windows only |
| `npm run checksums` | `release/SHA256SUMS.txt` over both files |

The `windows-installer` workflow builds the Windows installer, installs it over Electron 0.2.0 and checks that the old
app and its launch-at-login entry are gone, the data is still there, the new app starts, and it opens with a stand-in
for the LoL client.

## Still open

1. Windows: counting, overlay and tray need a real PC with the game.
2. Installing over the Electron app on macOS: does the Accessibility permission carry over? The signature requirement
   is identical, so it should.

To check by hand on macOS:

3. The win or loss of a match, looked up in the game's client.
4. The overlay shortcut, the tray menu, launch at login, the privacy pane buttons.
5. Saving a CSV and a share card, and the card next to one from the Electron build.
6. Update banner and usage statistics in a released build. Test builds have both switched off.

The dmg window has no background picture or icon layout. Optional: removing the Chromium cache folders that the
Electron app leaves in the data folder (decision D5).
