#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ ! -d android ]; then
  echo "Adding Android platform..."
  npx cap add android
fi

echo "Syncing production web assets..."
npx cap sync android

echo "Generating branded Android launcher icons..."
bash scripts/generate-android-icons.sh

if [ ! -s android/keystore.properties ] || [ ! -s android/release.keystore ]; then
  echo "Release signing is not configured. Refusing to create an unsigned or debug APK." >&2
  exit 1
fi

cd android
chmod +x gradlew
./gradlew clean assembleRelease --no-daemon

APK="app/build/outputs/apk/release/app-release.apk"
test -s "$APK"
BUILD_TOOLS="$(find "${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"
if [ -n "$BUILD_TOOLS" ] && [ -x "$BUILD_TOOLS/apksigner" ]; then
  "$BUILD_TOOLS/apksigner" verify --verbose "$APK"
fi
echo "Release APK ready: android/$APK"
sha256sum "$APK"
