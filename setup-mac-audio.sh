#!/usr/bin/env bash
# Lets InterviewNote hear the computer's sound on macOS 12 (macOS 13 and later need none of this).
#   ./setup-mac-audio.sh         installs the free BlackHole driver and turns the routing on
#   ./setup-mac-audio.sh --undo  sound goes to the normal output again
set -euo pipefail
cd "$(dirname "$0")"

VERSION=0.7.1
SHA256=57b540f27a3e29c37e310e01bee0fdfab76733087e47f997ef9dccf851400dcf
URL="https://existential.audio/downloads/BlackHole2ch-$VERSION.pkg"

[ "$(uname)" = Darwin ] || { echo "This is for Macs only." >&2; exit 1; }
xcode-select -p >/dev/null 2>&1 || {
  echo "Apple's command line tools are needed. Run: xcode-select --install" >&2; exit 1; }

DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
swiftc -suppress-warnings -o "$DIR/route" scripts/mac-audio-route.swift 2>/dev/null ||
  { echo "Could not build scripts/mac-audio-route.swift" >&2; exit 1; }

if [ "${1:-}" = --undo ]; then
  "$DIR/route" off
  exit
fi

if ! "$DIR/route" check; then
  if [ ! -d /Library/Audio/Plug-Ins/HAL/BlackHole2ch.driver ]; then
    echo "==> Downloading BlackHole $VERSION"
    curl -fsSL --retry 3 -o "$DIR/BlackHole.pkg" "$URL"
    echo "$SHA256  $DIR/BlackHole.pkg" | shasum -a 256 -c - >/dev/null ||
      { echo "The download is not the expected file, so it was not installed." >&2; exit 1; }
    echo "==> Follow the installer window that opens. It asks for your Mac password."
    open -W "$DIR/BlackHole.pkg"
  fi
  for _ in $(seq 1 15); do "$DIR/route" check && break; sleep 1; done
  "$DIR/route" check || {
    echo "BlackHole is not active. If you finished the installer, restart the Mac and run this again." >&2; exit 1; }
fi

"$DIR/route" on
echo "Restart InterviewNote, then press Listen."
echo "The volume keys do not work with this output: set the volume in the app that plays the sound."
echo "To go back: ./setup-mac-audio.sh --undo"
