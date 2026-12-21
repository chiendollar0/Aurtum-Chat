#!/usr/bin/env bash
# Cài app lên máy ảo iPhone, mở app, kiểm tra app còn chạy và chụp màn hình vào smoke/.
set -euo pipefail
APP_PATH="${1:?Dùng: smoke-ios.sh <App.app>}"
APP=com.pyincc.autumnchat
mkdir -p smoke
UDID="$(xcrun simctl list devices available -j | node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const phones = Object.entries(devices).filter(([os]) => os.includes("iOS")).sort()
    .flatMap(([, list]) => list.filter((d) => d.name.startsWith("iPhone")));
  console.log(phones.at(-1).udid)')"
xcrun simctl bootstatus "$UDID" -b
xcrun simctl install "$UDID" "$APP_PATH"
PID="$(xcrun simctl launch "$UDID" "$APP" | awk '{print $NF}')"
sleep 25
xcrun simctl io "$UDID" screenshot smoke/ios.png
if ! kill -0 "$PID"; then
  echo "::error::App đã thoát sau khi mở trên máy ảo iPhone"
  exit 1
fi
echo "iOS: app mở được và vẫn đang chạy (PID $PID)"
