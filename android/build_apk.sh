#!/usr/bin/env bash
# Build a signed, installable VibeRoom APK without Gradle.
#
# Requirements:
#   - JDK 17+ (JAVA_HOME)
#   - Android SDK with platform android-35 and build-tools 35.0.0
#     (ANDROID_SDK_ROOT or ANDROID_HOME)
#   - zip, unzip, python3 + pillow (only to regenerate the icon)
#
# Usage:
#   DEFAULT_SERVER_URL=https://your-viberoom.example bash android/build_apk.sh
#
# The default server URL is compiled into the APK as the first-launch value.
# Users can still change it in the app (welcome screen / connection error screen).
set -euo pipefail
cd "$(dirname "$0")"

ROOT="$(cd .. && pwd)"

# --- Java -------------------------------------------------------------------
if [ -z "${JAVA_HOME:-}" ]; then
  if command -v javac >/dev/null 2>&1; then
    JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")"
  else
    echo "ERROR: JDK 17+ not found. Set JAVA_HOME." >&2
    exit 1
  fi
fi
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

# --- Android SDK ------------------------------------------------------------
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [ -z "$SDK" ]; then
  for candidate in "$HOME/Android/Sdk" "/opt/android-sdk" "/usr/lib/android-sdk" "/tmp/viberoom-tools/sdk"; do
    if [ -d "$candidate/platforms" ]; then SDK="$candidate"; break; fi
  done
fi
if [ -z "$SDK" ] || [ ! -d "$SDK/platforms" ]; then
  echo "ERROR: Android SDK not found. Set ANDROID_SDK_ROOT." >&2
  exit 1
fi

BUILD_TOOLS_VERSION="${BUILD_TOOLS_VERSION:-35.0.0}"
BT="$SDK/build-tools/$BUILD_TOOLS_VERSION"
PLATFORM_JAR="$SDK/platforms/android-35/android.jar"
if [ ! -x "$BT/aapt2" ] || [ ! -f "$PLATFORM_JAR" ]; then
  echo "ERROR: Need build-tools;$BUILD_TOOLS_VERSION and platforms;android-35 in $SDK" >&2
  exit 1
fi

DEFAULT_SERVER_URL="${DEFAULT_SERVER_URL:-https://movie-solid-mistress-scanned.trycloudflare.com}"
KEYSTORE="${KEYSTORE:-$PWD/viberoom-release.keystore}"
KEYSTORE_PASSWORD="${KEYSTORE_PASSWORD:-viberoom}"
KEY_ALIAS="${KEY_ALIAS:-viberoom}"
OUT_APK="${OUT_APK:-$ROOT/public/VibeRoom.apk}"
BUILD="$PWD/build"

rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$BUILD/gen_src/app/viberoom/watch" "$(dirname "$OUT_APK")"

# --- Default server URL (generated Java constant) ---------------------------
HEX_URL=$(printf '%s' "$DEFAULT_SERVER_URL" | od -An -tx1 | tr -d ' \n')
cat > "$BUILD/gen_src/app/viberoom/watch/ServerConfig.java" <<JAVA
package app.viberoom.watch;

public final class ServerConfig {
    private static final String HEX = "$HEX_URL";
    public static final String DEFAULT_SERVER_URL = decode();

    private ServerConfig() {}

    private static String decode() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i + 1 < HEX.length(); i += 2) {
            sb.append((char) Integer.parseInt(HEX.substring(i, i + 2), 16));
        }
        return sb.toString();
    }
}
JAVA

# --- Icon (regenerate if missing) -------------------------------------------
if [ ! -f res/mipmap-xxxhdpi/ic_launcher.png ]; then
  python3 make_icon.py
fi

# --- Compile resources ------------------------------------------------------
"$BT/aapt2" compile --dir res -o "$BUILD/res.zip"
"$BT/aapt2" link \
  -o "$BUILD/base.apk" \
  -I "$PLATFORM_JAR" \
  --manifest AndroidManifest.xml \
  -R "$BUILD/res.zip" \
  --java "$BUILD/gen" \
  --auto-add-overlay

# --- Compile Java -----------------------------------------------------------
R_JAVA="$(find "$BUILD/gen" -name R.java | head -n 1)"
javac -source 8 -target 8 -encoding UTF-8 -Xlint:-options \
  -bootclasspath "$PLATFORM_JAR" \
  -classpath "$PLATFORM_JAR" \
  -d "$BUILD/classes" \
  src/app/viberoom/watch/MainActivity.java \
  "$BUILD/gen_src/app/viberoom/watch/ServerConfig.java" \
  "$R_JAVA"

# --- Dex --------------------------------------------------------------------
find "$BUILD/classes" -name '*.class' > "$BUILD/classes.list"
"$BT/d8" --lib "$PLATFORM_JAR" --min-api 24 --output "$BUILD/dex" $(cat "$BUILD/classes.list")

# --- Package, align, sign ---------------------------------------------------
cp "$BUILD/base.apk" "$BUILD/unaligned.apk"
(cd "$BUILD/dex" && zip -q "$BUILD/unaligned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair \
    -keystore "$KEYSTORE" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KEYSTORE_PASSWORD" -keypass "$KEYSTORE_PASSWORD" \
    -dname "CN=VibeRoom, OU=Mobile, O=VibeRoom, L=Moscow, C=RU" >/dev/null 2>&1
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEYSTORE_PASSWORD" \
  --key-pass "pass:$KEYSTORE_PASSWORD" \
  --out "$OUT_APK" \
  "$BUILD/aligned.apk"

"$BT/apksigner" verify --verbose "$OUT_APK" | head -n 5

echo "APK: $OUT_APK"
echo "Size: $(du -h "$OUT_APK" | cut -f1)"
echo "Default server: $DEFAULT_SERVER_URL"
