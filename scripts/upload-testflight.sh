#!/usr/bin/env bash
# Ký số bằng App Store Connect API key rồi gửi bản build lên TestFlight. Chạy sau prepare:ios.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [ -z "${APPLE_TEAM_ID:-}" ] || [ -z "${ASC_KEY_ID:-}" ] || [ -z "${ASC_ISSUER_ID:-}" ] || [ -z "${ASC_KEY_P8_BASE64:-}" ]; then
  echo "::warning::Chưa đủ secrets APPLE_TEAM_ID và ASC_*, bỏ qua bước gửi TestFlight."
  exit 0
fi
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
printf '%s' "$ASC_KEY_P8_BASE64" | base64 --decode > "$WORK/AuthKey.p8"
AUTH=(-allowProvisioningUpdates
  -authenticationKeyPath "$WORK/AuthKey.p8"
  -authenticationKeyID "$ASC_KEY_ID"
  -authenticationKeyIssuerID "$ASC_ISSUER_ID")
cat > "$WORK/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
</dict></plist>
PLIST
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$WORK/App.xcarchive" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic "${AUTH[@]}" -quiet archive
xcodebuild -exportArchive -archivePath "$WORK/App.xcarchive" \
  -exportPath "$WORK/export" -exportOptionsPlist "$WORK/export.plist" "${AUTH[@]}"
echo "Đã gửi bản build lên TestFlight"
