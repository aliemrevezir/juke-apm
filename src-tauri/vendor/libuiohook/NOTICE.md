# libuiohook (vendored)

- Source: https://github.com/kwhat/libuiohook (Copyright (C) 2006-2023 Alexander Barker)
- This copy was taken unchanged from `node_modules/uiohook-napi@1.5.5/libuiohook`, the same library the
  Electron build uses (only `include/`, `src/logger.*`, `src/darwin/` and `src/windows/`; `src/x11/` is not
  included).
- License: **GNU Lesser General Public License v3 or later (LGPL-3.0-or-later)**, see the header of every
  source file. Full text: https://www.gnu.org/licenses/lgpl-3.0.txt

The Tauri build links libuiohook statically (decision D3 in docs/tauri-migration-plan.md). The complete
source of the app, including this library and the build script that links it, is public in this
repository, so users can modify the library and relink the app.
