#!/usr/bin/env bash
# Tạo lại icon Android/iOS trong native/ từ www/icon-512.png. Chỉ cần chạy khi đổi logo (cần ImageMagick).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
SRC=www/icon-512.png
BG='#070B14'
RES=native/android/res
declare -A DENSITY=([mdpi]=100 [hdpi]=150 [xhdpi]=200 [xxhdpi]=300 [xxxhdpi]=400)
for d in "${!DENSITY[@]}"; do
  s=${DENSITY[$d]}; dir="$RES/mipmap-$d"; mkdir -p "$dir"
  icon=$((48 * s / 100)); fg=$((108 * s / 100)); logo=$((62 * s / 100))
  convert -size "${icon}x${icon}" "xc:$BG" \( "$SRC" -trim +repage -resize "$((icon*78/100))x$((icon*78/100))" \) -gravity center -composite -strip "$dir/ic_launcher.png"
  convert "$dir/ic_launcher.png" \( -size "${icon}x${icon}" xc:black -fill white -draw "circle $((icon/2)),$((icon/2)) $((icon/2)),0" \) -alpha off -compose CopyOpacity -composite -strip "$dir/ic_launcher_round.png"
  convert "$SRC" -trim +repage -resize "${logo}x${logo}" -background none -gravity center -extent "${fg}x${fg}" -strip "$dir/ic_launcher_foreground.png"
done
mkdir -p "$RES/values"
printf '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">%s</color>\n</resources>\n' "$BG" > "$RES/values/ic_launcher_background.xml"

IOS=native/ios/Assets.xcassets
mkdir -p "$IOS/AppIcon.appiconset" "$IOS/Splash.imageset"
# App Store từ chối icon có kênh trong suốt.
convert -size 1024x1024 "xc:$BG" \( "$SRC" -trim +repage -resize 800x800 \) -gravity center -composite -alpha off -strip "PNG24:$IOS/AppIcon.appiconset/AppIcon-512@2x.png"
for f in splash-2732x2732 splash-2732x2732-1 splash-2732x2732-2; do
  convert -size 2732x2732 "xc:$BG" \( "$SRC" -trim +repage -resize 512x512 \) -gravity center -composite -alpha off -strip "PNG24:$IOS/Splash.imageset/$f.png"
done
