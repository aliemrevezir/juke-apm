// Names and checksums of the release files. The names must never change: the download links in the welcome
// email and the update check in released apps look for exactly these.
//
//   node scripts/release-assets.cjs
//
// Copies the Windows installer, if it was just built here, to release/ and writes SHA256SUMS.txt over every
// release file that is there. For a full release put the installer from the CI job into release/ first.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MAC = "Juke-APM-mac-arm64.dmg";
const WINDOWS = "Juke-APM-Setup-win-x64.exe";
const SUMS = "SHA256SUMS.txt";

const root = path.resolve(__dirname, "..");
const release = path.join(root, "release");
const nsis = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");

/** Path of the Windows installer of this version, or null. Older builds stay in the folder, so match the version. */
function findInstaller(dir, version) {
  const name = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
  return name ? path.join(dir, name) : null;
}

/** Writes SHA256SUMS.txt for the release files in `dir`, in the format of `shasum -a 256`. */
function writeSums(dir) {
  const names = [MAC, WINDOWS].filter((n) => fs.existsSync(path.join(dir, n)));
  const lines = names.map((n) => `${createHash("sha256").update(fs.readFileSync(path.join(dir, n))).digest("hex")}  ${n}\n`);
  fs.writeFileSync(path.join(dir, SUMS), lines.join(""));
  return names;
}

module.exports = { MAC, WINDOWS, SUMS, release, findInstaller, writeSums };

if (require.main === module) {
  fs.mkdirSync(release, { recursive: true });
  const installer = findInstaller(nsis, require("../package.json").version);
  if (installer) fs.copyFileSync(installer, path.join(release, WINDOWS));
  const names = writeSums(release);
  if (names.length === 0) {
    console.error("No release files. Build one first: npm run tauri:package or npm run tauri:package:win");
    process.exit(1);
  }
  for (const n of names) console.log(`${(fs.statSync(path.join(release, n)).size / 1e6).toFixed(1)} MB  release/${n}`);
}
