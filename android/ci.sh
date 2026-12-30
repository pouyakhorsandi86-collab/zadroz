#!/usr/bin/env bash
# Test the tracked project without reusing developer signing material or build output.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
bt="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0"
export PATH="${JAVA_HOME:?Set JAVA_HOME}/bin:$PATH"
out="$PWD/android/build/ci"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out" "$tmp/android"
rm -f "$out/zadrooz-debug.apk" "$out/SHA256SUMS"
node --test tests/*.mjs
javac -d "$tmp/tests" android/src/NetworkPolicy.java tests/NetworkPolicyTest.java
java -ea -cp "$tmp/tests" ir.zadrooz.app.NetworkPolicyTest
cp -R android/{AndroidManifest.xml,build.sh,r8.pro,res,src} "$tmp/android/"
cd "$tmp"
check_apk() {
    local apk=$1 package=$2 info
    "$bt/zipalign" -c 4 "$apk"
    unzip -tq "$apk"
    info=$("$bt/aapt" dump badging "$apk")
    grep -F "package: name='$package' " <<<"$info"
    grep -Fx "application-label:'زادروز'" <<<"$info"
    grep -F "launchable-activity: name='ir.zadrooz.app.MainActivity'" <<<"$info"
    local network
    network=$("$bt/aapt" dump xmltree "$apk" res/xml/network_security_config.xml)
    grep -F 'cleartextTrafficPermitted=(type 0x12)0x0' <<<"$network"
    if [[ "$package" == ir.zadrooz.app ]]; then
        if grep -Eq 'domain-config|cleartextTrafficPermitted=.*0xffffffff' <<<"$network"; then
            echo 'Release network policy must not permit cleartext exceptions' >&2
            exit 1
        fi
    fi
    if unzip -Z1 "$apk" | grep -Ei '\.(p12|jks|keystore|key|pass|pfx)$'; then
        echo 'Unexpected signing material in APK' >&2
        exit 1
    fi
}

./android/build.sh debug
debug=android/build/zadrooz-debug.apk
check_apk "$debug" ir.zadrooz.app.debug
"$bt/apksigner" verify --verbose "$debug" > verify.txt
grep -Fx 'Verified using v2 scheme (APK Signature Scheme v2): true' verify.txt
grep -Fx 'Verified using v3 scheme (APK Signature Scheme v3): true' verify.txt

# Exercise R8 without creating a distributable release or touching the official key.
if ZADROOZ_ORIGIN=http://127.0.0.1:3000 ./android/build.sh release; then
    echo 'Release build accepted HTTP' >&2
    exit 1
else
    [[ $? == 2 ]]
fi
ZADROOZ_ORIGIN=https://ci.invalid ./android/build.sh release
check_apk android/build/zadrooz-release-unsigned.apk ir.zadrooz.app
grep -F '# compiler: R8' android/build/mapping.txt
cp "$debug" "$out/"
cd "$out"
sha256sum zadrooz-debug.apk > SHA256SUMS
sha256sum -c SHA256SUMS
