// electron-builder afterSign hook (macOS): electron-builder'ın ad-hoc imzaladığı .app'i
// kalıcı, kendinden imzalı "Juke APM Code Signing" sertifikasıyla yeniden imzalar.
//
// Neden: ad-hoc imzada macOS izinleri (Erişilebilirlik / Giriş İzleme) imzanın hash'ine
// bağlanır ve her derlemede sıfırlanır. Sabit sertifikayla tanım
// `identifier "dev.aliemrevezir.juke-apm" and certificate leaf = H"…"` olur, izin kalır.
//
// Neden `mac.identity` değil: electron-builder kimliği `security find-identity -v` ile arar;
// güvenilir olarak işaretlenmemiş kendinden imzalı sertifika o listede çıkmaz.
//
// Sertifika yoksa (başka makine, CI) ad-hoc imza korunur ve uyarı yazılır: derleme bozulmaz.
// Sertifikayı kurmak için: bash scripts/setup-signing.sh
// Kimlik adı JUKE_SIGN_IDENTITY ile değiştirilebilir; JUKE_SIGN_IDENTITY=- ad-hoc bırakır.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const NAME = process.env.JUKE_SIGN_IDENTITY || "Juke APM Code Signing";

/** Anahtar zincirlerinde adı tam eşleşen kod imzalama kimliğinin SHA-1'i (güvenilmese de) */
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

exports.default = async function macSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  if (NAME === "-") {
    console.log("  • mac-sign: JUKE_SIGN_IDENTITY=- → ad-hoc imza korunuyor");
    return;
  }
  const sha1 = findIdentity(NAME);
  if (!sha1) {
    console.warn(
      `  ⚠ mac-sign: "${NAME}" sertifikası bulunamadı, paket AD-HOC imzalı kaldı.\n` +
        "    Bu sürümde macOS izinleri sıfırlanır. Kurmak için: bash scripts/setup-signing.sh"
    );
    return;
  }
  // --deep: Electron Framework ve Helper uygulamaları da aynı kimlikle imzalanır
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", sha1, app], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  const req = execFileSync("/usr/bin/codesign", ["-d", "-r-", app], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  console.log(`  • mac-sign: "${NAME}" ile imzalandı → ${req.trim().split("\n").pop()}`);
};
