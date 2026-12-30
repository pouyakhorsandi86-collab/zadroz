#!/usr/bin/env bash
# Run only from a trusted checkout after reviewing the release build.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
bt="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0"
export PATH="${JAVA_HOME:?Set JAVA_HOME}/bin:$PATH"
key=${ZADROOZ_KEYSTORE:?Provide an absolute path to the release PKCS12}
pass=${ZADROOZ_PASSWORD_FILE:?Provide an absolute path to the password file}
for file in "$key" "$pass"; do
    [[ "$file" == /* && -f "$file" && -r "$file" ]] || { echo "Missing private file" >&2; exit 1; }
    [[ $(realpath "$file") != "$(cd .. && pwd -P)"/* ]] || { echo "Keep secrets outside Git" >&2; exit 1; }
done
apk=build/zadrooz-release-unsigned.apk
badging=$("$bt/aapt" dump badging "$apk")
[[ "$badging" == "package: name='ir.zadrooz.app' "* && "$badging" != *application-debuggable* ]] ||
    { echo "Unexpected package or debuggable build" >&2; exit 1; }
"$bt/zipalign" -c 4 "$apk"
tmp=$(mktemp -d "$PWD/build/sign.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
alias_name=zadrooz-release
keytool -exportcert -alias "$alias_name" -storetype PKCS12 -keystore "$key" \
    -storepass:file "$pass" -file "$tmp/key.der"
openssl x509 -in release-cert.pem -outform DER -out "$tmp/expected.der"
cmp -s "$tmp/key.der" "$tmp/expected.der" || { echo "Wrong signing certificate" >&2; exit 1; }
"$bt/apksigner" sign --ks "$key" --ks-type PKCS12 --ks-key-alias "$alias_name" \
    --ks-pass "file:$pass" --v4-signing-enabled false \
    --out "$tmp/signed.apk" "$apk"
"$bt/apksigner" verify --verbose --print-certs "$tmp/signed.apk" > "$tmp/result"
digest=$(sha256sum "$tmp/expected.der" | cut -d' ' -f1)
grep -Fx "Signer #1 certificate SHA-256 digest: $digest" "$tmp/result"
grep -Fx "Number of signers: 1" "$tmp/result"
grep -E '^Verified using v[23] scheme .*: true$' "$tmp/result"
mv "$tmp/signed.apk" build/zadrooz-release.apk
echo "Verified android/build/zadrooz-release.apk"
