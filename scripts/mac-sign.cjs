// macOS: signs an .app with the permanent, self-signed "Juke APM Code Signing" certificate.
// Used by the Tauri packaging (scripts/tauri-mac.cjs) and as electron-builder's afterSign hook.
//
// Why: with an ad-hoc signature macOS ties its permissions (Accessibility / Input Monitoring) to the hash of
// the signature, so they reset with every build. With a fixed certificate the requirement is
// `identifier "dev.aliemrevezir.juke-apm" and certificate leaf = H"…"`, and the permission stays.
//
// Why not the signing of electron-builder or Tauri: both look for identities that macOS trusts, and a
// self-signed certificate that is not marked as trusted is not on that list.
//
// Without the certificate (another computer, CI) the ad-hoc signature stays and a warning is printed.
// To create it: bash scripts/setup-signing.sh
// JUKE_SIGN_IDENTITY changes the name of the identity; JUKE_SIGN_IDENTITY=- keeps the ad-hoc signature.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const NAME = process.env.JUKE_SIGN_IDENTITY || "Juke APM Code Signing";

/** SHA-1 of the code-signing identity with exactly this name, trusted or not */
function findIdentity(name) {
  let out;
  try {
    out = execFileSync("/usr/bin/security", ["find-identity", "-p", "codesigning"], { encoding: "utf8" });
  } catch {
    return null;
  }
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"/);
    if (m && m[2] === name) return m[1];
  }
  return null;
}

/**
 * Signs and verifies the app. False: it stays ad-hoc signed.
 * hardened: macOS then refuses libraries injected from outside (DYLD_INSERT_LIBRARIES), which would otherwise
 * inherit the app's Accessibility permission. Not for Electron: its frameworks would need entitlements.
 */
function signApp(app, { hardened = false } = {}) {
  if (NAME === "-") {
    console.log("  • mac-sign: JUKE_SIGN_IDENTITY=-, the ad-hoc signature stays");
    return false;
  }
  const sha1 = findIdentity(NAME);
  if (!sha1) {
    console.warn(
      `  ⚠ mac-sign: no "${NAME}" certificate, the app stays AD-HOC signed.\n` +
        "    macOS permissions reset with this build. To create it: bash scripts/setup-signing.sh"
    );
    return false;
  }
  // --deep: also signs Electron's frameworks and helper apps
  execFileSync("/usr/bin/codesign", ["--force", "--deep", ...(hardened ? ["--options", "runtime"] : []), "--sign", sha1, app], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  const req = execFileSync("/usr/bin/codesign", ["-d", "-r-", app], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  console.log(`  • mac-sign: signed with "${NAME}" → ${req.trim().split("\n").pop()}`);
  return true;
}

exports.signApp = signApp;

/** electron-builder afterSign hook */
exports.default = async function macSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  signApp(path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`));
};
