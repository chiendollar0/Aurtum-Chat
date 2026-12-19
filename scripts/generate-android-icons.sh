#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="$ROOT/www/icon-512.png"
RES="$ROOT/android/app/src/main/res"
[[ -s "$SOURCE" ]] || { echo "Missing branded icon: $SOURCE" >&2; exit 1; }
command -v convert >/dev/null 2>&1 || { echo "ImageMagick is required." >&2; exit 1; }
declare -A SIZES=([mdpi]=48 [hdpi]=72 [xhdpi]=96 [xxhdpi]=144 [xxxhdpi]=192)
for density in "${!SIZES[@]}"; do
  size="${SIZES[$density]}"
  dir="$RES/mipmap-$density"
  mkdir -p "$dir"
  convert "$SOURCE" -resize "${size}x${size}^" -gravity center -extent "${size}x${size}" "$dir/ic_launcher.png"
  cp "$dir/ic_launcher.png" "$dir/ic_launcher_round.png"
  fg_size=$((size * 2))
  safe_size=$((fg_size * 66 / 100))
  convert "$SOURCE" -resize "${safe_size}x${safe_size}" -gravity center -background none -extent "${fg_size}x${fg_size}" "$dir/ic_launcher_foreground.png"
done
mkdir -p "$RES/mipmap-anydpi-v26" "$RES/values"
cat > "$RES/mipmap-anydpi-v26/ic_launcher.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
XML
cp "$RES/mipmap-anydpi-v26/ic_launcher.xml" "$RES/mipmap-anydpi-v26/ic_launcher_round.xml"
cat > "$RES/values/ic_launcher_background.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<resources><color name="ic_launcher_background">#070B14</color></resources>
XML
echo "Autumn Chat launcher icons generated for all Android densities."
