#!/bin/bash
set -euo pipefail

# Build the standard macOS iconset from the committed 512px app icon.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE="$ROOT/desktop/build/icon.png"
ICONSET="$ROOT/desktop/build/ACE-Portal.iconset"
OUTPUT="$ROOT/desktop/build/icon.icns"

test -f "$SOURCE"
mkdir -p "$ICONSET"
for spec in "16 16" "16 32" "32 32" "32 64" "128 128" "128 256" "256 256" "256 512" "512 512" "512 1024"; do
  read -r logical pixels <<< "$spec"
  suffix=""
  if [ "$pixels" -eq $((logical * 2)) ]; then suffix="@2x"; fi
  sips -z "$pixels" "$pixels" "$SOURCE" --out "$ICONSET/icon_${logical}x${logical}${suffix}.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$OUTPUT"
echo "Generated $OUTPUT"
