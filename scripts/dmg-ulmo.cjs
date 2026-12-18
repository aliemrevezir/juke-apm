// electron-builder afterAllArtifactBuild hook: recompress the finished macOS
// .dmg with LZMA (ULMO), which is noticeably smaller than the default UDZO.
//
// Why a hook and not `build.dmg.format`: electron-builder 26's config schema
// only allows UDRW|UDRO|UDCO|UDZO|UDBZ|ULFO there and rejects "ULMO".
// ULMO images mount on macOS 10.15+; Electron 45 needs a newer macOS anyway.
//
// The file keeps its path, so there are no new artifacts to return. No
// .dmg.blockmap is written (`dmg.writeUpdateInfo` is false): the app does not
// use electron-updater, and a blockmap would describe the UDZO image anyway.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

exports.default = async function dmgUlmo(buildResult) {
  for (const file of buildResult.artifactPaths) {
    if (!file.endsWith(".dmg")) continue;
    const tmp = file.replace(/\.dmg$/, ".ulmo.dmg");
    fs.rmSync(tmp, { force: true });
    execFileSync("hdiutil", ["convert", file, "-format", "ULMO", "-o", tmp, "-quiet"], { stdio: "inherit" });
    fs.renameSync(tmp, file);
  }
  return [];
};
