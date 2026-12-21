#!/usr/bin/env bash
# Cài APK lên máy ảo Android, mở app và chờ màn hình đăng nhập hiện ra. Ảnh và log nằm trong smoke/.
set -euo pipefail
APK="${1:?Dùng: smoke-android.sh <file.apk>}"
APP=com.pyincc.autumnchat
IMAGE='system-images;android-36;google_apis;x86_64'
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
mkdir -p smoke
{ yes 2>/dev/null || true; } | sdkmanager --install "$IMAGE" emulator platform-tools > smoke/sdk.log
echo no | avdmanager create avd --force -n smoke -k "$IMAGE" -d pixel_6
emulator -avd smoke -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > smoke/emulator.log 2>&1 &
trap 'adb logcat -d > smoke/logcat.txt 2>/dev/null || true; adb emu kill >/dev/null 2>&1 || true' EXIT
timeout 300 adb wait-for-device
timeout 300 adb shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n "$APP/.MainActivity"
for _ in $(seq 40); do
  sleep 3
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || continue
  adb shell cat /sdcard/ui.xml > smoke/ui.xml
  # Máy ảo chậm có thể hiện hộp thoại "isn't responding" che mất app
  if grep -q 'aerr_wait' smoke/ui.xml; then adb shell input keyevent KEYCODE_BACK; continue; fi
  if grep -q "$APP" smoke/ui.xml && grep -q 'Đăng nhập' smoke/ui.xml; then
    sleep 2
    adb exec-out screencap -p > smoke/android.png
    adb shell pidof "$APP"
    echo "Android: app mở được, màn hình đăng nhập đã hiện"
    exit 0
  fi
done
adb exec-out screencap -p > smoke/android-loi.png || true
echo "::error::App không hiện màn hình đăng nhập trên máy ảo Android"
exit 1
