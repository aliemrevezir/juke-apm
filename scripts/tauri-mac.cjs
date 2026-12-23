// macOS package of the Tauri build: builds Juke APM.app, signs it (scripts/mac-sign.cjs) and puts it into
// release/Juke-APM-mac-arm64.dmg. Run with: npm run tauri:package
//
// The dmg is made here and not by Tauri, because the app has to be signed before it goes in, and because
// Tauri cannot write ULMO (LZMA) images, which are noticeably smaller. They open on macOS 10.15 and later.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { signApp } = require("./mac-sign.cjs");
const { MAC, release, writeSums } = require("./release-assets.cjs");

if (process.platform !== "darwin" || process.arch !== "arm64") {
  console.error("Needs a Mac with Apple Silicon.");
  process.exit(1);
}

const root = path.resolve(__dirname, "..");
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit", cwd: root });

run("npx", ["tauri", "build", "--bundles", "app"]);
const app = path.join(root, "src-tauri/target/release/bundle/macos/Juke APM.app");
signApp(app, { hardened: true });

fs.mkdirSync(release, { recursive: true });
const dmg = path.join(release, MAC);
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "juke-dmg-"));
fs.chmodSync(stage, 0o755); // becomes the root of the volume; mkdtemp makes it private
try {
  // ditto keeps the signature intact
  run("/usr/bin/ditto", [app, path.join(stage, "Juke APM.app")]);
  // A second app with the same id on this Mac could be opened in place of the installed one
  fs.rmSync(app, { recursive: true, force: true });
  fs.symlinkSync("/Applications", path.join(stage, "Applications"));
  run("/usr/bin/hdiutil", ["create", "-volname", "Juke APM", "-srcfolder", stage, "-fs", "HFS+", "-format", "ULMO", "-ov", "-quiet", dmg]);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
run("/usr/bin/hdiutil", ["verify", "-quiet", dmg]);
writeSums(release);
console.log(`  • ${(fs.statSync(dmg).size / 1e6).toFixed(1)} MB  release/${MAC}`);
