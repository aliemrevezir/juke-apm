#!/bin/bash
# macOS: Juke APM'yi her derlemede aynı kimlikle imzalamak için kalıcı, kendinden imzalı
# bir kod imzalama sertifikası oluşturur ve login anahtar zincirine ekler. Bir kez çalıştırılır.
#
# Neden: ad-hoc imzada macOS (TCC) uygulamayı imzanın hash'iyle tanır; hash her derlemede
# değiştiği için Erişilebilirlik / Giriş İzleme izni her yeni sürümde sıfırlanır. Sabit bir
# sertifikayla imzalanınca tanım "bundle id + sertifika" olur ve izin sürümler arasında kalır.
# Bu, uygulamayı güncelleyen kullanıcılar için de geçerlidir.
#
# Kullanım:  bash scripts/setup-signing.sh            (login anahtar zinciri)
#            KEYCHAIN=/yol/test.keychain-db bash scripts/setup-signing.sh
#
# ÖNEMLİ: Sertifikanın özel anahtarını yedekle (Anahtar Zinciri Erişimi › "Juke APM Code Signing"
# › Dışa aktar). Kaybolursa yeni sertifikayla imzalanan ilk sürümde kullanıcılar izni bir kez
# yeniden vermek zorunda kalır.
set -euo pipefail

NAME="${JUKE_SIGN_IDENTITY:-Juke APM Code Signing}"
KEYCHAIN="${KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}"
# macOS'un kendi LibreSSL'i: ürettiği .p12'yi `security import` sorunsuz okur
OPENSSL=/usr/bin/openssl

if [[ "$(uname)" != "Darwin" ]]; then
  echo "Yalnızca macOS'ta çalışır." >&2
  exit 1
fi

if security find-certificate -c "$NAME" "$KEYCHAIN" >/dev/null 2>&1; then
  echo "Sertifika zaten var: \"$NAME\" ($KEYCHAIN)"
  security find-identity -p codesigning "$KEYCHAIN" | grep -F "\"$NAME\"" || true
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
P12_PASS="$("$OPENSSL" rand -hex 16)"

cat >"$TMP/cert.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
EOF

# 20 yıllık sertifika: süresi dolarsa TCC tanımı değişmez ama yenisini üretmek gerekmesin
"$OPENSSL" req -new -x509 -newkey rsa:2048 -nodes -sha256 -days 7300 \
  -config "$TMP/cert.cnf" -keyout "$TMP/key.pem" -out "$TMP/cert.pem" 2>/dev/null
"$OPENSSL" pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" \
  -name "$NAME" -passout "pass:$P12_PASS" -out "$TMP/id.p12" 2>/dev/null

# -T: codesign anahtarı her seferinde parola sormadan kullanabilsin
security import "$TMP/id.p12" -k "$KEYCHAIN" -P "$P12_PASS" -f pkcs12 \
  -T /usr/bin/codesign -T /usr/bin/security >/dev/null

echo "Oluşturuldu: \"$NAME\" ($KEYCHAIN)"
security find-identity -p codesigning "$KEYCHAIN" | grep -F "\"$NAME\"" || true
echo
echo "Not: sertifika güvenilir (trusted) olarak işaretlenmez, gerek de yok; 'CSSMERR_TP_NOT_TRUSTED'"
echo "ibaresi normaldir. Sıradaki adım: npm run package"
