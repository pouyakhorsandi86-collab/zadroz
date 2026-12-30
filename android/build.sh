#!/usr/bin/env bash
# Only debug APKs are signed here. Release signing is a separate step.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
sdk=${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK root}
sdk=$(cd "$sdk" && pwd)
bt="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-36/android.jar"
export PATH="${JAVA_HOME:?Set JAVA_HOME to JDK 21}/bin:$PATH"
variant=${1:-debug}
case "$variant" in
    debug)
        origin=${ZADROOZ_ORIGIN:-http://127.0.0.1:3000}
        package=ir.zadrooz.app.debug
        ;;
    release)
        origin=${ZADROOZ_ORIGIN:?Release requires a configured HTTPS origin}
        [[ "$origin" == https://* ]] || { echo "Release requires HTTPS" >&2; exit 2; }
        package=ir.zadrooz.app
        ;;
    *) echo "Usage: $0 [debug|release]" >&2; exit 2 ;;
esac
node -e '
  const input = process.argv[1], url = new URL(input);
  if (!url.hostname || input !== url.origin || (url.protocol !== "https:" && input !== "http://127.0.0.1:3000"))
    throw Error("Expected a canonical HTTPS origin without a trailing slash or path");
' "$origin"

mkdir -p build
out=$(mktemp -d "$PWD/build/tmp.XXXXXXXX")
trap 'rm -rf "$out"' EXIT
cp -R res "$out/"
if [[ "$origin" == http://127.0.0.1:3000 ]]; then
    cat > "$out/res/xml/network_security_config.xml" <<'XML'
<network-security-config>
    <base-config cleartextTrafficPermitted="false"/>
    <domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config>
</network-security-config>
XML
fi
printf 'package ir.zadrooz.app; final class BuildConfig { static final String START = "%s/app/?android=1"; }\n' "$origin" > "$out/BuildConfig.java"
"$bt/aapt2" compile --dir "$out/res" -o "$out/resources.zip"
"$bt/aapt2" link --rename-manifest-package "$package" -I "$platform" --manifest AndroidManifest.xml -o "$out/base.apk" "$out/resources.zip"
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$bt/core-lambda-stubs.jar:$platform" \
    -d "$out/classes" src/*.java "$out/BuildConfig.java"
classes=("$out"/classes/ir/zadrooz/app/*.class)
if [[ "$variant" == release ]]; then
    java -cp "$bt/lib/d8.jar" com.android.tools.r8.R8 --release --min-api 24 \
        --lib "$platform" --pg-conf r8.pro --pg-map-output "$out/mapping.txt" \
        --output "$out" "${classes[@]}"
    test -s "$out/mapping.txt"
else
    "$bt/d8" --min-api 24 --lib "$platform" --output "$out" "${classes[@]}"
fi
(cd "$out" && zip -q base.apk classes.dex)
"$bt/zipalign" -f -p 4 "$out/base.apk" "$out/aligned.apk"
if [[ "$variant" == release ]]; then
    "$bt/zipalign" -c 4 "$out/aligned.apk"
    mv "$out/mapping.txt" build/mapping.txt
    mv "$out/aligned.apk" build/zadrooz-release-unsigned.apk
    echo "android/build/zadrooz-release-unsigned.apk -> $origin/app/?android=1"
    exit 0
fi
key="$PWD/build/debug.p12"
if [[ ! -e "$key" ]]; then
    keytool -genkeypair -keystore "$key" -storepass android -alias androiddebugkey \
        -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Android Debug,O=Android,C=US'
fi
"$bt/apksigner" sign --ks "$key" --ks-pass pass:android --v4-signing-enabled false \
    --out "$out/debug.apk" "$out/aligned.apk"
"$bt/apksigner" verify --verbose "$out/debug.apk"
mv "$out/debug.apk" build/zadrooz-debug.apk
echo "android/build/zadrooz-debug.apk -> $origin/app/?android=1"
