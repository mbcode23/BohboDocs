#!/bin/bash
# Puts your logo into Bohbo Docs (the file pages and the editors).
# Usage: scripts/set-logo.sh path/to/logo.png   (a square .png or .svg works best)
set -euo pipefail
src=${1:?Usage: scripts/set-logo.sh path/to/logo.png}
root=$(cd "$(dirname "$0")/.." && pwd)
case "$src" in
  *.svg|*.SVG) ext=svg; mime=image/svg+xml ;;
  *.png|*.PNG) ext=png; mime=image/png ;;
  *) echo "Please use a .png or .svg file (a logo with a transparent background looks best)." >&2; exit 1 ;;
esac
rm -f "$root"/engine/branding/logo.svg "$root"/engine/branding/logo.png "$root"/app/public/logo.svg "$root"/app/public/logo.png
cp "$src" "$root/engine/branding/logo.$ext"
cp "$src" "$root/app/public/logo.$ext"
sed -i -E "s#logo\.(svg|png)#logo.$ext#g" "$root/engine/branding/branding.css" "$root/engine/branding/branding.js" "$root/app/src/views.js"
sed -i -E "s#image/(svg\+xml|png)#$mime#g" "$root/engine/branding/branding.js"
echo "Logo updated. Commit and push this change; GitHub then rebuilds Bohbo Docs with the new logo."
