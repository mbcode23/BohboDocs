#!/bin/bash
# Copies the Bohbo Docs branding into the editor's web files and links it from
# the editor page. Usage: apply-branding.sh BRANDING_DIR DIST_DIR
set -euo pipefail

branding_dir=$1
dist_dir=$2
page="$dist_dir/cool.html"

if [ ! -f "$page" ]; then
  echo "apply-branding: $page not found; the editor layout has changed." >&2
  exit 1
fi

rm -rf "$dist_dir/bohbo"
mkdir -p "$dist_dir/bohbo"
cp -a "$branding_dir"/. "$dist_dir/bohbo/"
chmod -R a+rX "$dist_dir/bohbo"

# Links are relative to cool.html, so they work under any server path.
if ! grep -q 'bohbo/branding.css' "$page"; then
  sed -i 's|</head>|<link rel="stylesheet" href="bohbo/branding.css">\n</head>|' "$page"
fi
if ! grep -q 'bohbo/branding.js' "$page"; then
  sed -i 's|</body>|<script src="bohbo/branding.js"></script>\n</body>|' "$page"
fi

grep -q 'bohbo/branding.css' "$page" || { echo "apply-branding: could not link branding.css" >&2; exit 1; }
grep -q 'bohbo/branding.js' "$page" || { echo "apply-branding: could not link branding.js" >&2; exit 1; }
echo "Bohbo Docs branding applied to $page"
