<p align="center">
  <a href="https://jukelab.app/apm/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-light.svg">
      <img src="docs/brand/logo-dark.svg" alt="Juke Lab" height="44">
    </picture>
  </a>
</p>

<h1 align="center">Juke APM</h1>

<p align="center">
  <strong>A free, open source APM, EAPM and CPS tracker for MOBA players.</strong><br>
  Counts your actions while you play, shows them in a tiny overlay and saves every match.
</p>

<p align="center">
  <a href="https://github.com/aliemrevezir/juke-apm/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/aliemrevezir/juke-apm?label=release&color=f5c542"></a>
  <a href="https://github.com/aliemrevezir/juke-apm/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/aliemrevezir/juke-apm/total?color=4aa3ff"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-3fb950"></a>
</p>

<p align="center">
  <a href="https://jukelab.app/apm/"><b>Website</b></a> ·
  <a href="https://github.com/aliemrevezir/juke-apm/releases/latest"><b>Download</b></a> ·
  <a href="#build-from-source"><b>Build from source</b></a> ·
  <a href="https://github.com/aliemrevezir/juke-apm/issues"><b>Report a bug</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/live.webp" alt="Live screen showing 127 actions per minute, 1 click per second and a bar for every second of the last 3 minutes" width="720">
</p>

## Why

Fast hands win trades. Juke APM shows you how fast yours really are, match after match, so you can see your mechanics improve instead of guessing. It works with League of Legends today.

It is a **counter, not a cheat**: it injects nothing, reads no game memory and never presses a key for you.

## Features

- **Live APM, EAPM and CPS.** Actions in the last 60 seconds, a 10-second burst value, clicks per second and your peak.
- **In-game overlay.** A small click-through badge with your current APM, how far you are from your own average and your CPS. Toggle with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>.
- **Automatic recording.** Starts when the match starts, stops when it ends. Nothing to press.
- **Post-match breakdown.** APM over time, pace by game phase, most pressed keys, keyboard heatmap, left/right click ratio, KDA and result.
- **History and stats.** Every match is saved, with daily trend, per-champion averages and win rate.
- **Share card.** Save a 1080×1350 picture of your match summary and post it anywhere.
- **CSV export.** Match list, timelines and key counts, ready for a spreadsheet.
- **English and Turkish.** Switch under Settings › Language.

<table>
  <tr>
    <td><img src="docs/screenshots/overlay.webp" alt="Overlay badge showing 90 APM, plus 24 percent against an average of 72, 90 EAPM, 0 CPS and a peak of 124"></td>
    <td><img src="docs/screenshots/match.webp" alt="Post-match screen with average APM, peak APM, clicks per second and an APM time chart"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/history.webp" alt="Match history grouped by day, with result, KDA, duration, average and peak APM"></td>
    <td><img src="docs/screenshots/share-card.webp" alt="Share card with APM, CPS and peak values"></td>
  </tr>
</table>

## Download

Get the latest build from **[jukelab.app/apm](https://jukelab.app/apm/)** or straight from [Releases](https://github.com/aliemrevezir/juke-apm/releases/latest).

| Platform | File |
| --- | --- |
| macOS (Apple Silicon) | `Juke-APM-mac-arm64.dmg` |
| Windows 10/11 (64-bit) | `Juke-APM-Setup-win-x64.exe` |

Each release ships a `SHA256SUMS.txt` so you can verify your download.

> **The app is not notarized by Apple or signed for Windows yet.**
> **Windows:** on the SmartScreen prompt click *More info › Run anyway*.
> **macOS:** try to open the app once, then click *Open Anyway* under *System Settings › Privacy & Security* (on macOS 14 and older, right-click the app › *Open* also works). Then allow **Accessibility** once under System Settings › Privacy & Security so it can count key presses. From 0.2.0 on, the app is signed with the same certificate on every release, so this permission stays when you update.
> For the overlay, set the game to **Borderless** window mode.

### Updates

Juke APM checks [Releases](https://github.com/aliemrevezir/juke-apm/releases) a few times a day and shows a banner when a new version is out. *Download* fetches the installer for your platform in the browser: quit the app, then open the `.dmg` and drag Juke APM into Applications (macOS) or run the installer (Windows). Your matches and settings stay. *Settings › About › Check now* checks on demand.

## Privacy and safety

- **Counts, never logs.** Only how many keys you press and how often you click. Key order is not stored, so typed text cannot be rebuilt.
- **Read-only match info.** Match data comes from the local data service the game itself provides on `127.0.0.1:2999`. If that misses the result, it is filled in read-only from the local game client.
- **Your data stays on your machine** as plain JSON files:
  - macOS: `~/Library/Application Support/juke-apm/`
  - Windows: `%APPDATA%\juke-apm\`
- **Anonymous usage counts** (app version and platform, match start and end with duration, mode, champion and average APM/CPS; never key data or your account name) can be turned off in Settings. Builds run from source never send them.
- **Update check:** the app asks the public GitHub API for the latest release. Nothing about you is sent beyond a normal web request.

## How it counts

| Metric | Definition |
| --- | --- |
| **Action** | A key press (auto-repeat from holding a key is ignored) or a mouse click. Modifier keys are off by default. |
| **APM** | Actions in the last 60 seconds. The burst value is the last 10 seconds × 6. |
| **EAPM** | APM without repeats of the same key or button within 100 ms, which filters right-click spam. |
| **CPS** | Clicks in the last second, plus a 5-second average. |

To have the app ready for every match, turn on *Settings › Open with the LoL client*. It then opens in the menu bar or tray when the client starts. On macOS nothing runs in the background until then, on Windows a small process waits for the client.

Sessions shorter than 60 seconds are dropped. Outside a match nothing is saved, unless you start a manual session from the Live tab. New installations do not count outside matches at all; *Listen outside matches too* in Settings turns that on.

## Build from source

Requirements: a current Node.js LTS release, npm, [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system (Xcode Command Line Tools on macOS, the C++ build tools on Windows).

```bash
git clone https://github.com/aliemrevezir/juke-apm.git
cd juke-apm
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the app with hot reload |
| `npm test` | TypeScript unit tests (Vitest) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Rust unit tests; run `npm run build:renderer` once before |
| `npm run typecheck` | TypeScript checks |
| `npm run doctor` | Count key and click events for a few seconds, to debug permissions |
| `npm run setup:signing` | One time, macOS: create the local code-signing certificate (see below) |
| `npm run package` | macOS arm64 `.dmg` in `release/` |
| `npm run package:win` | Windows x64 installer in `release/`, on a Windows PC |
| `npm run checksums` | `SHA256SUMS.txt` over the files in `release/` |
| `npm run dev:browser` | UI in a browser with mock data, no Rust needed |

### Code signing on macOS

macOS ties Accessibility and Input Monitoring permissions to an app's signature. With an ad-hoc signature that changes on every build, so the permissions reset after each update. `npm run setup:signing` creates a self-signed **Juke APM Code Signing** certificate in your login keychain once; `scripts/mac-sign.cjs` then re-signs every package with it, and permissions survive rebuilds and updates. Without the certificate the build still works and stays ad-hoc signed, with a warning. Back up the certificate's private key: releases signed with a different certificate make users grant the permissions again.

### Project layout

```
src/
  shared/    pure TypeScript: types, metrics engine, summaries, live data parser, CSV, i18n
  renderer/  React UI: Live, History, Stats, Settings, overlay, share card
src-tauri/   the app itself, in Rust (Tauri): input hook, match poller, sessions, storage, overlay, tray
scripts/     packaging and diagnostics helpers
config/      Vite, Vitest and TypeScript configs
build/       source of the app icons in src-tauri/icons
docs/        screenshots and brand assets for this README
```

UI strings live in `src/shared/i18n/en.ts` and `tr.ts`; both must have the same keys and placeholders (`i18n.test.ts` checks this).

## Contributing

Bug reports, ideas and pull requests are welcome. Please open an [issue](https://github.com/aliemrevezir/juke-apm/issues) first for larger changes, and run the tests and `npm run typecheck` before sending a PR.

## Part of Juke Lab

[**Juke Lab**](https://jukelab.app) makes small tools for MOBA mechanics. They measure and train; they never touch the game.

- **[Juke APM](https://jukelab.app/apm/)**: this app, free and open source.
- **[Juke Dodge](https://jukelab.app/dodge/)**: a skillshot dodging and kiting trainer.
- **[Guides](https://jukelab.app/blog/)**: mechanics guides on APM, reaction time and dodging.

## License

[MIT](LICENSE) © 2026 Ali Emre Vezir

<sub>Juke APM is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</sub>
