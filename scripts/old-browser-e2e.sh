#!/usr/bin/env bash
# Run the wall's old-browser E2E project in a real Chromium 85, the browser
# of a 2022 Samsung TV and the oldest the wall is built for.
#
#   npm run build && npm run test:e2e:old-browser [-- <playwright args>]
#
# The build is fetched once from Chromium's own snapshot archive into
# node_modules/.cache (about 130 MB unpacked) and reused after that. Set
# HS_OLD_BROWSER to a browser of your own to skip the fetch.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -z "${HS_OLD_BROWSER:-}" ]; then
  case "$(uname -s)" in
    Darwin) platform="Mac";       revision="782782"; zip="chrome-mac.zip";   binary="chrome-mac/Chromium.app/Contents/MacOS/Chromium" ;;
    Linux)  platform="Linux_x64"; revision="782790"; zip="chrome-linux.zip"; binary="chrome-linux/chrome" ;;
    *) echo "No Chromium 85 build is known for $(uname -s). Set HS_OLD_BROWSER to one." >&2; exit 2 ;;
  esac
  cache="node_modules/.cache/hs-old-chromium/85-$revision"
  if [ ! -x "$cache/$binary" ]; then
    echo "Fetching Chromium 85 ($platform $revision)..."
    mkdir -p "$cache"
    curl -fsSL -o "$cache/$zip" "https://commondatastorage.googleapis.com/chromium-browser-snapshots/$platform/$revision/$zip"
    unzip -q -o "$cache/$zip" -d "$cache"
    rm "$cache/$zip"
    # A downloaded app is quarantined on a Mac and will not start until cleared.
    if [ "$platform" = "Mac" ]; then xattr -dr com.apple.quarantine "$cache" 2>/dev/null || true; fi
  fi
  HS_OLD_BROWSER="$PWD/$cache/$binary"
fi

export HS_OLD_BROWSER
exec npx playwright test --project=old-browser "$@"
