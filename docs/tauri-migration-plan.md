# Juke APM: Electron → Tauri 2 migration plan

> **Done.** Kept for its decisions and measurements. 0.3.0 is the first release on Tauri. The paths under `src/main`
> and `src/preload` named below are last in the tag `v0.3.0`.

Author: Claude, for Ali · Date: 2026-12-19 · Based on `main` at `6366152` (v0.2.0)

## 1. Summary

Juke APM ships today as an Electron 45 app: the installed macOS app is 251 MB, the dmg 89 MB and the
Windows installer about 103 MB. A Tauri v2 spike (`archive/tauri-spike` branch of the private
`aliemrevezir/juke-landing` repository, folder `spike-tauri/`) proved on macOS that the two risky parts,
global key/mouse capture through libuiohook and the click-through in-game overlay, work in Tauri, and that
the shell shrinks to a 3.26 MB app and a 1.50 MB dmg. **Nothing was tried on Windows.**

The plan:

1. **Phase 0 is a gate, not a coding phase.** Run the spike on a real Windows PC (build, key counting,
   overlay over a Borderless game, installer size) and close the two macOS gaps the spike left open (real
   match, permission flow). If the Windows overlay cannot be made click-through and transparent, **the
   migration stops** and the app stays on Electron.
2. Build the Tauri app **next to** the Electron app in this repository (`src-tauri/`), one PR per phase.
   Electron stays the shipping app until the cut-over phase, so every merged PR leaves a working,
   releasable product.
3. Keep `src/renderer` (React UI) and `src/shared` (pure TypeScript) as they are. The only renderer change
   is a new implementation of the existing `window.lolapm` bridge on top of Tauri `invoke`/`listen`,
   installed before React mounts, so views and components do not change.
4. Rewrite the Electron main process (`src/main`, about 1,900 lines without tests) in Rust. The parts of
   `src/shared` that must run while no window is open (the metrics engine, match summary, Live Client
   parser, update matching) get a Rust twin that is checked against the TypeScript original with shared
   golden fixtures.
5. Keep user data where it is (same folder, same JSON files), keep the bundle identifier and signing
   certificate on macOS so permissions should survive, keep the release asset names, keep the
   preview-then-release flow.

Measured and estimated sizes are in [section 11](#11-expected-sizes); timing in [section 12](#12-rough-timeline).

## 2. Goals and non-goals

Goals

- Much smaller downloads and installs on macOS and Windows.
- Lower memory and CPU use while idling in the tray during a match.
- Same features, same UI, same behaviour, same data. A user who updates should not notice anything except
  the download size.

Non-goals

- No new features, no UI redesign, no change to how APM/EAPM/CPS are computed.
- No auto-updater (the app keeps "check and open the release page"; see risks for why).
- No Linux build, no Intel Mac build (neither ships today).
- No change to the website, welcome email or release-asset names.

## 3. Inventory of the Electron app and the Tauri counterpart

Legend for "How": **Keep** = the TypeScript stays and runs unchanged; **Port** = rewrite in Rust with the
same behaviour and the same test cases; **Plugin** = an official Tauri plugin replaces it; **Built-in** =
Tauri core API; **Reuse spike** = start from the spike's working Rust/C code.

### 3.1 Main process (`src/main`)

| Electron feature | Where today | Tauri counterpart | How |
| --- | --- | --- | --- |
| Global key/mouse capture (`uiohook-napi`), `keydown`/`keyup`/`mousedown`, status `stopped/error/no-permission/running` | `input/hook.ts` | libuiohook compiled by `cc` in `build.rs`, C shim → Rust, hook thread of its own; events go straight into the Rust engine, not over IPC | **Reuse spike** (`hook.rs`, `native/shim.c`, `vendor/libuiohook`) |
| Accessibility check (`systemPreferences.isTrustedAccessibilityClient(false)`, one prompting call with `true`) | `input/hook.ts:37,80` | `AXIsProcessTrusted()` / `AXIsProcessTrustedWithOptions(prompt)` in `native/shim_mac.m`; never call `hook_run()` without permission (libuiohook would open the dialog itself) | **Reuse spike** |
| Open System Settings pane (`x-apple.systempreferences:…Privacy_ListenEvent` / `Privacy_Accessibility`) | `index.ts:235` | `tauri-plugin-opener` `open_url` from a Rust command | **Plugin** |
| Game focus watcher: macOS `lsappinfo front` every 1 s; Windows long-lived PowerShell printing the foreground process; 3 failures disable the filter | `input/focus.ts` | macOS: `NSWorkspace.frontmostApplication.bundleIdentifier` through `objc2` (no child process). Windows: `GetForegroundWindow` + `GetWindowThreadProcessId` + `QueryFullProcessImageNameW` through the `windows` crate (no PowerShell). Same LoL bundle prefix / process names, same 1 s interval | **Port** (simpler than today; parsers' test cases become name-matching tests) |
| Live Client poller `https://127.0.0.1:2999/liveclientdata/allgamedata`, self-signed TLS, 1 s poll, 1.5 s timeout, start detection by game clock, end after 20 failures | `liveclient/poller.ts` + `shared/liveclient/parse.ts` | `reqwest` (rustls, `danger_accept_invalid_certs` on a client that only ever talks to 127.0.0.1) on a tokio task. The webview cannot do this (self-signed certificate) | **Port** poller and parser |
| LCU lockfile (`LeagueClient:pid:port:password:protocol`), candidate paths incl. `LOL_APM_LOCKFILE` env | `lcu/lockfile.ts` | Rust `parse_lockfile` + same candidate list | **Port** |
| LCU client (Basic auth `riot:<password>`, self-signed TLS, 2 s timeout) | `lcu/client.ts` | same `reqwest` client as above | **Port** |
| Result resolver (end-of-game stats, then match history, retries 10 s…30 min, 7-day backfill) and result matching rules | `lcu/resolver.ts`, `lcu/result.ts` | tokio task with the same delay table; pure matching functions | **Port** |
| Session manager (auto start/stop, manual start/stop, 90 s reconnect grace, min session length, focus filter, modifier counting) | `session/manager.ts` | Rust `SessionManager` owning the engine | **Port** |
| Metrics engine (live APM/EAPM/CPS, rolling windows, `toMatchRecord`) | `shared/metrics/engine.ts`, `rolling.ts` | Rust twin of the engine; TypeScript copy stays for the UI and as reference | **Port** with parity fixtures (section 4.3) |
| Match storage: `<data>/matches/<id>.json`, `matches/index.json`, `settings.json`, atomic write (tmp + rename), index rebuild on mismatch | `storage/store.ts` | Rust `MatchStore`/`SettingsStore`, `serde_json`, same file names, same pretty-printing, same id regex, same atomic write | **Port** |
| Legacy data copy from `…/lol-apm-cpc` (only when target is empty, never deletes) | `migrate.ts` | same rule in Rust, run on first start | **Port** |
| Data folder from `app.getPath('userData')` | `index.ts` | explicit path `dirs::data_dir()/juke-apm` (not Tauri's `app_data_dir()`, which would use the bundle identifier) | **Port** (section 5) |
| Log file `<data>/juke-apm.log`, 300 s diagnostic line | `log.ts`, `index.ts:336` | small Rust logger to the same file (or `tauri-plugin-log` with a fixed target); no key content in logs, as today | **Port** |
| Overlay window 236×118, frameless, transparent, no shadow, not focusable, skip taskbar, always on top, `screen-saver` level + 1, visible on all workspaces and over full screen, ignores mouse, top-right of the display under the cursor, `showInactive` | `overlay/window.ts` | macOS: Tauri window converted to `NSPanel` with `tauri-nspanel` (non-activating, level 1001, `canJoinAllSpaces | fullScreenAuxiliary`). Windows: Tauri window options + `set_ignore_cursor_events(true)`; fall back to setting `WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE` on the HWND if Phase 0 shows the Tauri call is not enough | **Reuse spike** (`overlay.rs`, mapping table at its top) |
| Overlay visibility gate (show at once, hide after 1.5 s grace) | `overlay/visibility.ts` | Rust gate with the same constants | **Port** |
| Overlay hotkey `Control+Shift+O`, 400 ms debounce, registration result shown in Settings | `overlay/hotkey.ts`, `shared/overlay/hotkey.ts` | `tauri-plugin-global-shortcut` (`ctrl+shift+KeyO`); debounce in Rust; label still from `shared/overlay/hotkey.ts` | **Plugin** + small port |
| Tray: template icon (16/32 px), tooltip refreshed every 250 ms, menu Open / Overlay (checkbox, shows accelerator) / Quit, click opens window | `index.ts:454-480`, `trayIcon.ts` | Tauri `TrayIconBuilder` (`tray-icon` feature), `icon_as_template(true)` on macOS, `CheckMenuItem` for the overlay; menu labels from a JSON exported from `shared/i18n` at build time | **Built-in** |
| Main window 1120×740 (min 820×560), `hiddenInset` title bar with traffic lights at 14,14, dark background, shown on ready, hide instead of close when `keepRunningInTray` | `index.ts:47-80` | `WebviewWindowBuilder` with `title_bar_style(Overlay)`, `hidden_title(true)`, `traffic_light_position`, `background_color`, `visible(false)` then show after first paint; `CloseRequested` → `prevent_close` + hide | **Built-in** |
| Block new windows and navigation (`setWindowOpenHandler` deny, `will-navigate` prevent) | `index.ts:65-66`, `overlay/window.ts:98-99` | `on_navigation` returning false for anything but the app origin, no `window.open` capability, strict CSP | **Built-in** |
| Single instance; second launch shows the window | `index.ts:34-45` | `tauri-plugin-single-instance` (registered first) | **Plugin** |
| `--hidden` start (tray only, no Dock icon) | `startup.ts`, `index.ts:382-385` | read `std::env::args()`; `set_activation_policy(Accessory)` while hidden, `Regular` when the window is shown | **Port** |
| Dock show/hide on macOS | `index.ts:87,385` | activation policy as above | **Built-in** |
| Launch at login (`app.setLoginItemSettings`) | `index.ts:426-429` | `tauri-plugin-autostart`, or a direct `SMAppService.mainApp` call on macOS to keep the mechanism the Electron build used (decision D4) | **Plugin** |
| Quit flow: finish active session, stop poller/focus/resolver/updates/hotkey/overlay/hook, flush analytics (≤ 2 s), then quit | `index.ts:391-417` | `RunEvent::ExitRequested` → `prevent_exit`, async shutdown with the same order and the same 2 s cap, then `exit(0)` | **Built-in** |
| Windows `session-end` (logoff/shutdown) saves the active session | `index.ts:419` | Tauri has no event for it. Handle `WM_QUERYENDSESSION`/`WM_ENDSESSION` on a hidden message window (`windows` crate), and write the active session to disk every 30 s as a safety net | **Port** (risk R6) |
| Update check: GitHub `releases/latest` of `aliemrevezir/juke-apm`, 15 s after start then every 6 h, 10 s timeout, `User-Agent: JukeAPM/<version>`, asset matching, trusted-URL check, "download" opens the release page | `update.ts`, `shared/update.ts` | tokio task + `reqwest`; Rust twin of `assetMatches`, `isTrustedReleaseUrl`, `parseRelease`, `compareVersions`, `parseVersion`; opening the page via `tauri-plugin-opener` | **Port** (TS copy stays for the UI) |
| PostHog analytics: `https://eu.i.posthog.com/i/v0/e/`, 7 event names, `distinct_id` from `<data>/analytics-id`, `last-version` file for `app_updated`, gated by the setting, 5 s send timeout | `analytics.ts` | Rust `Analytics` with the same host, key, events, files and gate; add a `runtime: "tauri"` property so Electron and Tauri builds can be told apart | **Port** |
| Save dialogs for CSV and share card; default share-card folder = Pictures | `index.ts:182,208` | `tauri-plugin-dialog` save dialog in Rust; `dirs::picture_dir()` | **Plugin** |
| CSV export (single match keys/timeline, all matches) | `index.ts:164-198` + `shared/csv.ts` | build the CSV in the **renderer** with the unchanged `shared/csv.ts`, then one Rust command writes the string after the save dialog | **Keep** (moves from main to renderer) |
| Share card: renderer draws a 1080×1350 canvas, main validates `data:image/png;base64,` + PNG magic bytes, saves, tracks `share_card_saved` | `renderer/shareCardCanvas.ts`, `index.ts:200-216` | canvas code unchanged; Rust command does the same validation and write | **Keep** (renderer) + **Port** (validation) |
| Key totals across all matches | `index.ts:164` | Rust command over the stored records (same result shape) | **Port** |
| Open matches folder / reveal log | `shell.openPath`, `shell.showItemInFolder` | `tauri-plugin-opener` `open_path` / `reveal_item_in_dir` | **Plugin** |
| `app:info` (`version, logPath, userData, electron, platform, overlayHotkey`) | `index.ts:242` | same fields; `electron` becomes `runtime` (Tauri + WebView version). The one place where the renderer's type changes | **Port** (+ one-line UI change) |
| State push `state:update` at 4 Hz only while a window is visible | `index.ts:342-347` | Rust interval task, emits only to visible windows | **Port** |
| macOS signing (`scripts/mac-sign.cjs`, "Juke APM Code Signing", `--deep`) and ULMO dmg (`scripts/dmg-ulmo.cjs`) | `scripts/` | same logic in a post-build script that signs the `.app` and builds the dmg itself (section 8) | **Port** (scripts) |
| `npm run doctor` (`scripts/hook-doctor.cjs`) | `scripts/` | `cargo run --bin hook-doctor` or a hidden `--doctor` flag | **Port** (small) |

### 3.2 Renderer and shared code

| Part | Tauri plan |
| --- | --- |
| `src/renderer/**` (React views, components, overlay page, `shareCardCanvas.ts`, `lang.ts`, `hooks.ts`) | **Keep.** Built by plain Vite (two entries, `index.html` and `overlay.html`) instead of `electron-vite`. |
| `src/renderer/mock.ts` + `npm run dev:browser` | **Keep.** Still the way to work on the UI without a backend. |
| `src/shared/i18n`, `keymap.ts`, `keycodes.json`, `overlay/motivation.ts`, `shareCard.ts`, `csv.ts`, `metrics/summarize.ts` (charts), `metrics/insights.ts`, `types.ts` | **Keep**, used by the UI exactly as today. |
| `src/shared/metrics/engine.ts`, `rolling.ts`, `summarize.ts#toSummary`, `liveclient/parse.ts`, `update.ts` | **Keep** for the UI **and** add a Rust twin for the background core, verified with shared fixtures (section 4.3). |
| `src/shared/i18n` strings needed by Rust (tray menu, toasts raised by the core) | A build step exports the needed keys to `src-tauri/gen/i18n.json`; a vitest test fails if the export is stale. One source of truth stays in TypeScript. |

## 4. Architecture

### 4.1 Where the logic lives (decision D1)

The app has to count, run sessions, poll the game, save matches and show the overlay **while no window is
open** (tray mode, `--hidden`). In Electron that is the Node main process. Tauri has no JavaScript runtime
outside webviews, so this code must live somewhere that does not depend on a visible window.

| Option | What it means | Verdict |
| --- | --- | --- |
| **A. Rust core (recommended)** | Everything that runs headless is Rust. TypeScript stays for everything that is drawn. Shared logic the core needs gets a Rust twin, held equal to the TypeScript original by golden fixtures. | One runtime in the background, no timer throttling, the hot path (thousands of input events per minute) never crosses into JavaScript. Cost: about 600 lines of shared logic exist twice. |
| B. Keep a hidden webview as "main process" | The current `src/main` TypeScript runs in an invisible window and talks to Rust for I/O. | Rejected: WebKit and WebView2 throttle or suspend timers in hidden views, the LCU and Live Client need self-signed TLS the webview refuses, and every key press would cross IPC. Counting accuracy is the product, so this is too fragile. |
| C. Embed a JS engine (QuickJS via `rquickjs`) in the Rust core | Bundle `src/shared/metrics` with esbuild and run it inside Rust. | Possible fallback if keeping one copy of the engine matters more than simplicity. Adds ~1–2 MB, a second runtime to debug, and timer plumbing. Not recommended unless parity tests keep failing. |
| D. Node/Bun sidecar | Ship a JS runtime next to the app. | Rejected: adds 40–90 MB and cancels the point of the migration. |

### 4.2 Process and thread layout (Option A)

- **Main thread:** Tauri/tao event loop, windows, tray, menus. Nothing slow runs here: libuiohook waits on
  the main thread for key translation on macOS, so a blocked main thread delays keyboard input system-wide
  (spike finding). Every command that does I/O is `async` or `#[tauri::command(async)]`.
- **Hook thread:** `hook_run()`; pushes `(kind, code, raw, time)` into a lock-free channel.
- **Core task (tokio):** owns the engine, session manager, stores; consumes the hook channel; runs the
  250 ms state tick.
- **Network tasks (tokio):** Live Client poller, LCU resolver, update checker, analytics sender.
- **Focus watcher:** a 1 s tokio interval calling the OS APIs directly.

### 4.3 Keeping TypeScript and Rust equal (parity fixtures)

- `scripts/gen-parity-fixtures.ts` (run by vitest, not by hand) feeds recorded **synthetic** input streams
  and Live Client snapshots (the existing `allgamedata-real.json`) through the TypeScript engine,
  `toMatchRecord`, `toSummary`, `parse` and the update helpers, and writes inputs + expected outputs to
  `src-tauri/tests/fixtures/*.json`.
- `cargo test` replays the same inputs through Rust and compares outputs field by field (numbers rounded as
  `round1`/`round2` do).
- A vitest test regenerates the fixtures in memory and fails if the committed files differ, the same idea
  as the Dodge baseline files. An intentional change to the engine means: change the TypeScript, regenerate,
  change the Rust until `cargo test` passes, and explain the change in the commit.
- No real user data goes into fixtures (public repository).

### 4.4 The `window.lolapm` bridge

Today `src/preload/index.ts` exposes 29 methods and 8 event subscriptions through `contextBridge`. The
renderer only ever talks to `window.lolapm`, and `main.tsx` already installs `mock.ts` when it is missing.

Plan:

1. Move the `LolApmApi` type from `src/preload` to `src/shared/bridge.ts` so the renderer no longer
   depends on the preload folder.
2. Add `src/renderer/bridge/tauri.ts` that implements `LolApmApi` with `@tauri-apps/api`:
   - each method → `invoke('<command>', args)`; command names mirror today's channels
     (`matches:list` → `matches_list`), arguments keep their names;
   - each `onX(cb)` → `listen('<event>', e => cb(e.payload))`, returning the unlisten function; event
     names stay exactly as today (`state:update`, `session:changed`, `matches:changed`, `settings:changed`,
     `hook:status`, `liveclient:status`, `update:status`, `toast`).
3. `main.tsx` and `overlay/main.tsx` pick the implementation at start: `window.__TAURI_INTERNALS__` →
   Tauri bridge, `window.lolapm` already present → Electron preload, neither → `mock.ts`. Views and
   components do not change.
4. Rust structs use `#[serde(rename_all = "camelCase")]` so JSON matches `src/shared/types.ts`. A contract
   test serializes one sample of each payload in Rust and type-checks it in vitest against the TypeScript
   types (fixture JSON + `satisfies`).
5. Capabilities: the main window may call the app commands and the dialog/opener commands it needs; the
   overlay window may only listen to `state:update` and `settings:changed`. Strict CSP, no remote URLs.

`exportMatchCsv` and `exportAllCsv` keep their signatures: the Tauri bridge builds the CSV with
`shared/csv.ts` and calls one `save_text_file` command. `appInfo().electron` becomes `runtime`; the
Settings "About" line is the only UI change.

## 5. User data, settings and permissions

### 5.1 Data folder

| | Electron today | Tauri plan |
| --- | --- | --- |
| macOS | `~/Library/Application Support/juke-apm` | **same folder**, resolved as `dirs::data_dir()/juke-apm` |
| Windows | `%APPDATA%\juke-apm` | **same folder** (`dirs::data_dir()` is Roaming AppData) |
| Webview cache | Chromium files inside the same folder | Tauri's own default (`app_local_data_dir`, by bundle identifier); separate from user data |

Because the folder and file formats do not change, **there is no data migration**: the Tauri build reads
`settings.json`, `matches/index.json`, `matches/*.json`, `analytics-id` and `last-version` where they are.
The existing `lol-apm-cpc` → `juke-apm` copy is ported unchanged for users coming from the oldest builds.

Rules for the Rust stores:

- Read every field the Electron build writes; ignore unknown fields; write the same field names and
  formatting, so a user can go back to Electron 0.2.0 without losing anything (rollback path).
- Run the existing settings sanitizer rules (`sanitizeSettingsPatch`) on load and on update.
- `last-version` makes the first Tauri start send `app_updated` from the Electron version, which doubles as
  an adoption signal.
- Leftover Chromium files (`Cache`, `Code Cache`, `GPUCache`, `Local Storage`, …) in the data folder are
  dead weight after the switch. Optional clean-up after the first successful Tauri start, by an explicit
  allow-list only, never touching `matches`, `settings.json`, `backup`, logs or id files (decision D5).
  The renderer does not use `localStorage`, so nothing of value is in them.

### 5.2 macOS permissions (Accessibility / Input Monitoring)

macOS stores these grants per app with a code requirement. Since 0.2.0 the Electron build's requirement is
`identifier "dev.aliemrevezir.juke-apm" and certificate leaf = H"…"` (see `scripts/mac-sign.cjs`).

Plan: give the Tauri bundle the **same identifier** (`dev.aliemrevezir.juke-apm`), the **same bundle name**
(`Juke APM.app`) and sign it with the **same "Juke APM Code Signing" certificate**. The stored requirement
then matches the new binary, so the grant **should carry over without a new prompt**.

This is expected, not proven: the spike used ad-hoc signing and a different identifier. It is checked in
Phase 0b on Ali's Mac by installing a signed Tauri build over the signed Electron 0.2.0 build. If macOS asks
again anyway, nothing breaks: the app shows the same permission screen as on a first install, and the
release notes say "allow Accessibility once more".

Never call `hook_run()` before `AXIsProcessTrusted()` is true; prompt only from the explicit button and
once at first start, matching today's behaviour.

### 5.3 Windows

- No permissions to carry over.
- Electron-builder installed per user under `%LOCALAPPDATA%\Programs\juke-apm` with its own uninstaller
  entry. The Tauri NSIS installer installs elsewhere by default, so without care the user ends up with two
  apps and two Start menu entries. The Tauri installer gets an NSIS `PREINSTALL` hook that: closes a running
  `Juke APM.exe`, finds the electron-builder uninstall entry under `HKCU\…\Uninstall`, and runs its
  uninstaller silently (it keeps app data by default). Exact key name and switches to be confirmed in
  Phase 0 (open question Q3).
- Launch-at-login: if `launchAtLogin` is on, the first Tauri start registers its own entry and removes the
  Electron one so the app does not start twice (single-instance would hide it, but the entry would still
  be stale).

## 6. Phase 0: validation gate (do this first)

No migration code is written until Phase 0 passes.

### 6a. Windows validation (blocking)

Follow `spike-tauri/WINDOWS.md` on the `archive/tauri-spike` branch of `juke-landing`, on a real Windows
10/11 PC, and record results in the Windows table of `spike-tauri/SONUC.md`.

| Check | Pass condition |
| --- | --- |
| Builds (`npx tauri dev` and `npx tauri build --bundles nsis`) | both succeed; libuiohook compiles with MSVC |
| Key/mouse capture | key codes for Q W E R D F 1 4 Space equal `keycodes.json`; left/right/middle click counted; 5 minutes of normal use without crash or input lag |
| Capture with LoL + Vanguard running | counters rise in a Practice Tool game |
| Overlay transparent | no black/white box around the card, in `dev` and in the installed build |
| Overlay click-through (tauri #11461) | clicks reach the window below, in the installed build |
| No focus steal, not in taskbar | typing window keeps focus; overlay absent from taskbar (Alt+Tab noted) |
| Over LoL in Borderless mode | overlay stays on top, game keeps focus, clicks reach the game |
| Installer size | NSIS `.exe` size and installed folder size written down |

The compile-and-size part can also run on a GitHub Actions `windows-latest` runner if no Windows PC is
free right away; the interactive checks need a real PC with LoL.

**Stop rule:** if transparency or click-through fails and setting the extended window styles on the HWND
(`WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE`) does not fix it within about two working days,
**stop the migration and stay on Electron.** Same if key capture does not work while Vanguard is running.
A failing check that has a known workaround (for example the taskbar entry) does not stop the migration;
it becomes a task in Phase 5.

### 6b. macOS gaps left by the spike

| Check | Pass condition |
| --- | --- |
| Real LoL match, Borderless and Full Screen (steps in `SONUC.md`) | overlay on top, counters rise, clicks reach the game, game keeps focus |
| Permission flow of the packaged app started from Finder | grant via the button works; hook starts after "restart listener" |
| Permission carry-over | a spike build with identifier `dev.aliemrevezir.juke-apm`, signed with "Juke APM Code Signing", installed over Electron 0.2.0, starts counting without a new prompt (result decides the release-note text, not go/no-go) |

Phase 0 output: a short results note in `docs/` (this repository) and a go/no-go line in the PR that adds it.

## 7. Phases (one PR each, working app after each)

Electron stays the shipping app until Phase 7. "Tauri app runs" means `npm run tauri:dev` works on macOS;
Windows is checked at the end of each phase from Phase 3 on (CI build + manual run when a PC is available).

| Phase | PR content | Working app at the end | Est. |
| --- | --- | --- | --- |
| **0** | Results of section 6, no app code | Electron 0.2.x unchanged | 1–2 days (needs a Windows PC) |
| **1. Bridge seam** | `LolApmApi` type moved to `src/shared/bridge.ts`; `main.tsx`/`overlay/main.tsx` choose bridge (Electron/mock); renderer build split into a plain Vite config usable by both runtimes. No behaviour change. | Electron app, identical | 1–2 days |
| **2. Tauri skeleton + read path** | `src-tauri/` with main window (title bar, size, hide-on-close), single instance, data-folder resolution, settings + match store **read** commands, `app_info`, `matches_list/get/keyTotals`, open folder/log; Tauri bridge in the renderer. Spike code copied in, comments translated to English. | Electron ships; Tauri shows History/Stats/Settings from the real data folder (read-only) | 3–5 days |
| **3. Input + engine** | libuiohook hook from the spike, permission check/prompt, Rust engine twin + parity fixtures, 4 Hz `state:update`, `hook:status`, `hook_restart`, open-permission-pane; manual session start/stop with store **write** (atomic, same format). | Tauri app counts live and records manual sessions | 5–8 days |
| **4. Game integration** | Live Client poller + parser twin, session manager (auto start/stop, grace, filters), focus watcher (native APIs), LCU lockfile/client/resolver, `matches_delete`, settings update + sanitizer, logging. | Tauri app records real matches automatically, with results | 5–8 days |
| **5. Overlay, tray, hotkey, lifecycle** | Overlay window (NSPanel on macOS, Windows styles per Phase 0), visibility gate, global shortcut, tray with i18n labels, `--hidden`, Dock policy, launch at login, quit/shutdown flow, Windows end-session handler + periodic session autosave. | Tauri app has full in-game behaviour | 5–7 days |
| **6. Remaining features** | Update checker twin, analytics (`runtime` property), CSV via renderer + `save_text_file`, share card save, legacy `lol-apm-cpc` copy, hook doctor, `app_info.runtime` UI line. Feature-parity checklist (section 3) fully ticked. | Tauri app has every Electron feature | 3–5 days |
| **7. Packaging and preview** | Tauri bundle config, macOS sign + ULMO dmg script, NSIS config + PREINSTALL hook, asset renaming + `SHA256SUMS.txt` script, npm scripts. Preview pre-release on private `juke-landing`. | Both builds produce installers; preview is tested by Ali | 3–5 days + Ali's test time |
| **8. Cut-over** | Release on `juke-apm` after approval; then remove Electron (`src/main`, `src/preload`, electron-builder config, `uiohook-napi`, Electron deps), drop main-process vitest files whose Rust counterpart exists, update README "Build from source". | Tauri only | 1–2 days |

Phases 2–6 can be paused at any time without affecting users, because nothing ships from them.

## 8. Tests

Today: `npm test` runs **170 vitest tests** on current `main` (the request said 167; three were added
since): **81 in `src/shared`**, **89 in `src/main`**.

| Group | Plan |
| --- | --- |
| `src/shared/**` (81) | Unchanged. Run on every PR as today. |
| `src/main/**` (89) | Stay and keep running while Electron exists (until Phase 8). Each file gets a Rust counterpart **with the same case names** in the phase that ports it: `lcu/lockfile`, `lcu/result`, `lcu/resolver`, `liveclient/poller`, `input/focus` (name matching instead of command-output parsing), `session/manager`, `storage/store`, `migrate`, `update`, `analytics`, `overlay/hotkey`, `overlay/visibility`, `overlay/window` (position maths), `startup`. A table in the Phase 8 PR maps every removed TypeScript test to its Rust test; a TypeScript test may only be deleted when its counterpart exists. |
| New: parity fixtures | Engine, `toMatchRecord`, `toSummary`, Live Client parser, update helpers (section 4.3). |
| New: bridge contract | Rust-serialized payload samples type-checked against `src/shared/types.ts` (section 4.4). |
| New: i18n export | Generated `src-tauri/gen/i18n.json` matches `src/shared/i18n`. |
| Rust code that needs the OS (hook, overlay, tray) | Not unit-tested; covered by the Phase 0 checklist rerun on the preview build, on both platforms. |
| Commands | `npm test` (vitest), `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run typecheck`, `cargo clippy -D warnings`. A GitHub Actions workflow on macOS and Windows runners runs all four (the repository has no CI today; adding one is part of Phase 2). |

On Ali's Mac, local test runs use `nice -n 19` and are skipped while the Live Client API answers (game running).

## 9. Packaging and release

### 9.1 Names that must not change

| Platform | Release asset | Why |
| --- | --- | --- |
| macOS arm64 | `Juke-APM-mac-arm64.dmg` | welcome email link and the in-app update check (`assetMatches`) look for these names in the latest release of `aliemrevezir/juke-apm` |
| Windows x64 | `Juke-APM-Setup-win-x64.exe` | same |
| both | `SHA256SUMS.txt` | README tells users to verify |

Tauri names its outputs `Juke APM_<version>_aarch64.dmg` and `Juke APM_<version>_x64-setup.exe`, so a
`scripts/release-assets.sh` (or `.cjs`) copies them to `release/` under the fixed names above and writes
`SHA256SUMS.txt`. The existing `update.test.ts` cases for these names stay and get a Rust twin.

Inside the dmg the app is still `Juke APM.app`, so an update is the usual drag-and-replace and existing
Dock/login items keep pointing to the right path.

Compatibility with users on Electron: their update checker sees the new release, finds the asset by the
unchanged name and opens the release page. Nothing in the old app needs to change.

### 9.2 macOS build and signing

- `tauri.conf.json`: `identifier` `dev.aliemrevezir.juke-apm`, `productName` `Juke APM`,
  `bundle.macOS.signingIdentity: "-"` (Tauri signs ad-hoc), minimum macOS version kept at what 0.2.0
  supports (Electron 45: macOS 12), `macos-private-api` for the transparent overlay.
- Build with `CI=true npx tauri build --bundles app` (no Finder scripting).
- Post-build script, ported from `scripts/mac-sign.cjs`: find "Juke APM Code Signing" in the login
  keychain by SHA-1 (the certificate is self-signed and untrusted, so `security find-identity -v` and
  Tauri's own signing do not see it), `codesign --force --deep --sign <sha1>`, verify, print the
  designated requirement. No certificate → keep ad-hoc and warn, as today. `JUKE_SIGN_IDENTITY` kept.
- Same script builds the dmg with `hdiutil` and converts it to ULMO (ported from `scripts/dmg-ulmo.cjs`).
- Notarization stays out of scope (not done today either).

### 9.3 Windows build

- NSIS, `installMode: currentUser`, LZMA compression, `webviewInstallMode: embedBootstrapper` (+~1.8 MB;
  installs WebView2 only on the rare PC without it). `offlineInstaller` and `fixedRuntime` are rejected
  because they add 127–180 MB.
- `allowToChangeInstallationDirectory` equivalent: Tauri's NSIS directory page.
- PREINSTALL hook removes the Electron install (section 5.3).
- No Windows code signing today; SmartScreen text in README unchanged.
- Built on a Windows machine or a `windows-latest` runner (this Mac cannot cross-build the MSVC target).

### 9.4 Release flow (unchanged)

1. Build both installers, rename, write `SHA256SUMS.txt`.
2. Pre-release on private `aliemrevezir/juke-landing` (for example `v0.3.0-preview.1`), English notes.
3. Ali installs over the current Electron build on macOS and, if possible, Windows; reruns the Phase 0
   checklist and plays a real match.
4. After Ali's approval, the real release with the same files on `aliemrevezir/juke-apm`. Notes mention
   the size drop and, if Phase 0b showed it, that macOS may ask for Accessibility once more.
5. Rollback: re-publish Electron 0.2.x as latest; data stays compatible both ways (section 5.1).

## 10. Risks and open questions

### Risks

| # | Risk | Likelihood / impact | Mitigation |
| --- | --- | --- | --- |
| R1 | Windows overlay not click-through or not transparent (tauri #11461 never confirmed fixed) | medium / **blocking** | Phase 0 gate; HWND extended-style fallback; otherwise stop |
| R2 | libuiohook behaves differently with Vanguard under Tauri | low / blocking | Phase 0 check; same C library as today |
| R3 | `tauri-nspanel` (third party) breaks on a Tauri/tao upgrade | medium / high on macOS | pin exact versions of `tauri`, `tao`, `wry`, `tauri-nspanel`; upgrade only with the overlay checklist |
| R4 | Rust engine drifts from the TypeScript engine | medium / medium | parity fixtures fail the build; engine changes always land in both |
| R5 | macOS asks for permissions again after the switch | medium / low | same identifier + certificate; tested in Phase 0b; release note if needed |
| R6 | Windows logoff/shutdown loses the active session (no Tauri event) | medium / low | end-session handler on a hidden window + 30 s autosave |
| R7 | Main thread blocked → system-wide key lag on macOS | low / high | no sync I/O on the main thread; all I/O commands async (spike finding) |
| R8 | WKWebView/WebView2 render differences in the React UI (fonts, `backdrop-filter`, canvas, recharts) | medium / low | visual pass on both platforms in Phase 2 and Phase 7; the share card is drawn on canvas and compared pixel-wise with the Electron output |
| R9 | Old Windows install left behind or double autostart | medium / low | PREINSTALL hook + autostart clean-up, tested in the preview |
| R10 | LGPL-3.0 libuiohook linked statically into an MIT app | low / low | the whole app source is public, which keeps relinking possible; keep `NOTICE.md` and license text in the bundle. Alternative: ship it as a separate `.dylib`/`.dll` (decision D3) |
| R11 | Mid-match update or crash corrupts JSON | low / medium | same atomic write as today; parity tests on the store format |
| R12 | Scope creep during the rewrite | medium / medium | no new features until Phase 8 is merged |

### Decisions needed from Ali

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Core architecture (section 4.1) | Option A, Rust core with parity fixtures |
| D2 | Version number of the first Tauri release | `0.3.0` (no user-visible feature change, but a new runtime) |
| D3 | libuiohook: static (as in the spike) or separate library | static, with notice file |
| D4 | macOS launch-at-login: `tauri-plugin-autostart` (LaunchAgent) or direct `SMAppService` like Electron | direct `SMAppService`, so existing login items keep working |
| D5 | Delete leftover Chromium files from the data folder | yes, allow-list only, after the first successful start |
| D6 | Who runs Phase 0 on Windows, and on which PC | Ali's call; CI can cover build and size only |

### Open questions to answer during Phase 0

- Q1. Does `set_ignore_cursor_events(true)` give real click-through on Windows 10 and 11?
- Q2. Exact installed size of the full app on Windows and the share of the WebView2 bootstrapper.
- Q3. Exact electron-builder uninstall registry key and silent-uninstall switches for this app id.
- Q4. Exact name of the Electron login-item entry on Windows (`HKCU\…\Run`) to remove.
- Q5. Does the permission grant carry over on macOS with identical identifier and certificate?

## 11. Expected sizes

**Measured** (spike, macOS arm64, `opt-level="s"`, LTO, strip, `panic="abort"`; `kanit/paketli-derleme.txt`
in the spike):

| | Electron 0.2.0 | Tauri spike |
| --- | --- | --- |
| Installed `.app` | 251 MB | 3.26 MB (3,420,262 bytes) |
| dmg | 89 MB | 1.50 MB (1,570,990 bytes) |
| Windows installer | ~103 MB | not measured |

**Estimated** (not measured; the spike has two tiny HTML pages, the real app adds React + recharts,
tray, networking, storage and plugins):

| | Estimate |
| --- | --- |
| macOS installed `.app` | 8–15 MB |
| macOS dmg | 4–7 MB |
| Windows NSIS installer (incl. ~1.8 MB WebView2 bootstrapper) | 5–10 MB |
| Windows installed folder | 10–20 MB |
| Idle memory in tray (no window) | well below Electron's, since no Chromium renderer processes run; to be measured in Phase 7 |

Phase 7 replaces every estimate with a measurement in the preview release notes.

## 12. Rough timeline

| Block | Effort |
| --- | --- |
| Phase 0 (gate) | 1–2 days, mostly Ali's time on a Windows PC and a Mac match |
| Phases 1–6 (build the Tauri app next to Electron) | about 4–6 weeks of focused work |
| Phase 7 (packaging, preview, Ali's testing) | about 1 week including test time |
| Phase 8 (release and clean-up) | 1–2 days |
| **Total** | **about 5–8 weeks**, consistent with the spike's estimate of 3–6 weeks for the Rust port alone |

The biggest uncertainty is Phase 0: a Windows overlay workaround could add a week, or end the migration.

## 13. Sources

- Spike: `aliemrevezir/juke-landing`, branch `archive/tauri-spike`, `spike-tauri/SONUC.md`, `README.md`,
  `WINDOWS.md`, `src-tauri/`.
- Current app: this repository at `6366152`, `src/main`, `src/preload`, `src/shared`, `scripts/`,
  `package.json`.
- Tauri v2 plugin docs (autostart, global-shortcut, single-instance, dialog, opener) and NSIS installer
  hooks: <https://v2.tauri.app/plugin/>.
