#!/usr/bin/env bash
# Build APK debug trên máy có JDK 21 và Android SDK 36.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
bash scripts/prepare-native.sh android
cd android
chmod +x gradlew
./gradlew assembleDebug
echo "✅ android/app/build/outputs/apk/debug/app-debug.apk"
