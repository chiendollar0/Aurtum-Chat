#!/usr/bin/env bash
# Cài app lên máy ảo iPhone, mở app và chờ màn hình đăng nhập hiện ra. Ảnh nằm trong smoke/.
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
# Đọc chữ trên ảnh chụp để chắc chắn giao diện đã hiện, không phải màn hình trắng
for _ in $(seq 20); do
  sleep 5
  xcrun simctl io "$UDID" screenshot smoke/ios.png 2>/dev/null
  if ! kill -0 "$PID"; then
    echo "::error::App đã thoát sau khi mở trên máy ảo iPhone"
    exit 1
  fi
  swift scripts/read-screen.swift smoke/ios.png > smoke/ios.txt
  if grep -qi 'nhập nhân viên\|nhap nhan vien\|bothelper' smoke/ios.txt; then
    cat smoke/ios.txt
    echo "iOS: app mở được, màn hình đăng nhập đã hiện"
    exit 0
  fi
done
cat smoke/ios.txt
echo "::error::App không hiện màn hình đăng nhập trên máy ảo iPhone"
exit 1
