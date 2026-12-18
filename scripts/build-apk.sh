#!/usr/bin/env bash
set -euo pipefail

if [ ! -d "android" ]; then
  echo "→ Adding Android platform..."
  npx cap add android
fi

echo "→ Syncing web assets to Android..."
npx cap sync android

echo "→ Building Debug APK..."
cd android
chmod +x gradlew
./gradlew assembleDebug

APK_PATH="app/build/outputs/apk/debug/app-debug.apk"
echo "✅ Built: android/${APK_PATH}"
