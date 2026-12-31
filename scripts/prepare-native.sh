#!/usr/bin/env bash
# Tạo (nếu chưa có) và đồng bộ dự án native từ mã web: prepare-native.sh android|ios
set -euo pipefail
PLATFORM="${1:?Dùng: prepare-native.sh android|ios}"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

npm run --silent build:web
[ -d "$PLATFORM" ] || npx cap add "$PLATFORM"
npx cap sync "$PLATFORM"
node scripts/configure-native.mjs "$PLATFORM"
