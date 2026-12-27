#!/bin/sh
# Pass the path to a web-ready 4K MP4. Only the allowlisted files are published.
set -eu
uhd=${1:?Provide the web-ready 4K MP4}
case "$uhd" in /*) ;; *) uhd="$PWD/$uhd" ;; esac
cd "$(dirname "$0")"
test "$(wc -c < "$uhd")" -le 26214400 || { echo "4K file exceeds 25 MiB" >&2; exit 1; }
mkdir -p dist
cp "$uhd" dist/first-light-4k.mp4
cp ../docs/first-light.mp4 dist/first-light.mp4
cp ../client/public/icon.svg dist/
cp ../node_modules/@fontsource/londrina-solid/files/londrina-solid-latin-400-normal.woff2 dist/title.woff2
cp ../node_modules/@fontsource/londrina-solid/LICENSE dist/font-license.txt
ffmpeg -nostdin -v error -y -ss 3.18 -i dist/first-light.mp4 -frames:v 1 -vf scale=1280:720 -q:v 3 dist/poster.jpg
cp index.html _headers dist/
