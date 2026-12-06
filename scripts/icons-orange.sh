#!/usr/bin/env bash
# The fork's own icons (app/src-tauri/icons-orange): the app's icon in Claude's orange instead of
# blue, so this fork's builds stand out from upstream's. The blue background gradient is swapped
# for an orange one (top #CC6A48 to bottom #E2885F); the white envelope, its edges and the
# transparent corners stay as they are. build-mac.sh and the fork's CI build with them
# (app/src-tauri/tauri.orange.conf.json). Run again if app/src-tauri/icons changes.
# Needs ImageMagick 7 (`brew install imagemagick`) and macOS's iconutil.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/app/src-tauri/icons/icon.png"
OUT="$ROOT/app/src-tauri/icons-orange"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/icons-orange.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT"

# How white a pixel is: its chroma against the blue background's at that row (a vertical
# gradient, chroma 160 at y=150 to 208 at y=850 in the 1024 px icon); then orange * (1-m) + white * m.
magick "$SRC" -channel RGB -fx '
  kc = max(r, max(g, b)) - min(r, min(g, b));
  kb = (160 + (j - 150) * 48 / 700) / 255;
  km = min(1, max(0, 1 - kc / kb));
  kt = j / h;
  ko = channel(0.80 + 0.086 * kt, 0.416 + 0.117 * kt, 0.282 + 0.091 * kt, 0);
  ko * (1 - km) + km' +channel "$OUT/icon.png"

magick "$OUT/icon.png" -resize 32x32 "$OUT/32x32.png"
magick "$OUT/icon.png" -resize 128x128 "$OUT/128x128.png"
magick "$OUT/icon.png" -resize 256x256 "$OUT/128x128@2x.png"
magick "$OUT/icon.png" -define icon:auto-resize=256,128,64,48,32,16 "$OUT/icon.ico"

SET="$WORK/icon.iconset"
mkdir -p "$SET"
for s in 16 32 128 256 512; do
  magick "$OUT/icon.png" -resize ${s}x${s} "$SET/icon_${s}x${s}.png"
  magick "$OUT/icon.png" -resize $((s * 2))x$((s * 2)) "$SET/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$SET" -o "$OUT/icon.icns"
echo "icons in $OUT"
