#!/usr/bin/env bash
# Installs or updates InterviewNote on any Mac with macOS 12 or later (M1 to M4 and newer, Intel):
#   curl -fsSL https://interviewnote.tech/install-mac.sh | bash
#   bash install-mac.sh                 the same, from this folder
#   bash install-mac.sh some-file.dmg   uses a file you already have
# The app is not notarized by Apple, so a copy downloaded with a browser is blocked at the first start,
# and from macOS 15 right-click > Open no longer helps. Running this is how you say that you trust it.
# On its first start the app installs the rest by itself: Google Chrome, its AI tools and, on macOS 12,
# the audio driver.
set -euo pipefail

STATUS_URL=https://scorpion-server.goldyagarwal81.workers.dev/api/status
APP_ID=com.interviewnote.desktop
WORK=

fail() { echo "$1" >&2; exit 1; }

cleanup() {
  [ -n "$WORK" ] || return 0
  hdiutil detach "$WORK/dmg" -quiet -force 2>/dev/null || true
  rm -rf "$WORK"
}

# In a function, so that a download of this script that is cut off runs nothing.
main() {
  [ "$(uname)" = Darwin ] || fail "This is for Macs only."
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 12 ] || fail "InterviewNote needs macOS 12 or later."
  [ "$(id -u)" -ne 0 ] || fail "Run this without sudo."

  # Not uname -m: in a Terminal that runs through Rosetta it says Intel on an Apple Silicon Mac.
  local arch=x64 cpu=x86_64
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then arch=arm64 cpu=arm64; fi

  WORK=$(mktemp -d)
  trap cleanup EXIT
  local dmg=${1:-}
  if [ -z "$dmg" ]; then
    echo "By installing you confirm that you are 18 or older and accept https://interviewnote.tech/terms.html"
    echo "and https://interviewnote.tech/privacy.html"
    local url
    curl -fsSL --retry 3 -o "$WORK/status.json" "$STATUS_URL" || fail "Cannot reach the download server. Check your internet connection."
    url=$(plutil -extract downloads.mac-arm64 raw -o - "$WORK/status.json") || fail "There is no Mac download right now."
    url=${url/arm64/$arch}
    case "$url" in https://*) ;; *) fail "There is no Mac download right now." ;; esac
    echo "==> Downloading InterviewNote for $arch"
    dmg=$WORK/InterviewNote.dmg
    curl -fL --retry 3 --progress-bar -o "$dmg" "$url" || fail "The download failed. There may be no version for this kind of Mac ($arch)."
  fi

  echo "==> Checking"
  mkdir "$WORK/dmg"
  hdiutil attach "$dmg" -nobrowse -readonly -quiet -mountpoint "$WORK/dmg" || fail "The file could not be opened: $dmg"
  local new=$WORK/dmg/InterviewNote.app
  [ "$(plutil -extract CFBundleIdentifier raw -o - "$new/Contents/Info.plist" 2>/dev/null)" = "$APP_ID" ] || fail "This file does not contain InterviewNote."
  codesign --verify --deep --strict "$new" || fail "The app is damaged. Download it again."
  [[ $(file "$new/Contents/MacOS/InterviewNote") == *"$cpu"* ]] ||
    fail "This file is for the other kind of Mac. This Mac needs the $arch file."

  local folder=/Applications
  [ -w "$folder" ] || { folder=$HOME/Applications; mkdir -p "$folder"; }
  local app=$folder/InterviewNote.app updating=
  [ ! -d "$app" ] || updating=1

  echo "==> Installing in $folder"
  if pgrep -x InterviewNote >/dev/null; then
    pkill -x InterviewNote || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -x InterviewNote >/dev/null || break; sleep 1; done
  fi
  rm -rf "$app.new"
  ditto "$new" "$app.new"
  xattr -dr com.apple.quarantine "$app.new" 2>/dev/null || true
  rm -rf "$app"
  mv "$app.new" "$app"

  # An ad-hoc signature differs in every build. macOS then ignores the permission it still shows as on,
  # so clear it and let it ask again.
  local signature
  signature=$(codesign -dv "$app" 2>&1 || true)
  if [ -n "$updating" ] && [[ $signature == *Signature=adhoc* ]]; then
    for service in ScreenCapture Microphone; do tccutil reset "$service" "$APP_ID" >/dev/null 2>&1 || true; done
    echo "macOS will ask for the permissions again."
  fi

  open "$app"
  echo "==> Done. InterviewNote is starting; the first start can take a minute."
  echo "It now installs what it still needs. Allow the microphone and the screen when macOS asks."
}

main "$@"
