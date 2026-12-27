#!/usr/bin/env bash
# Builds the public InterviewNote .dmg files (pass lock ON) from the code in this folder.
# Run it on a Mac:  ./script.sh
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

[ "$(uname)" = Darwin ] || { echo "Run this on a Mac." >&2; exit 1; }
command -v npm >/dev/null || { echo "Node.js 22.12 or later is needed: https://nodejs.org" >&2; exit 1; }

curl -sf -o /dev/null --max-time 15 --retry 3 --retry-all-errors https://github.com ||
  { echo "Cannot reach github.com, which the build needs. Check your internet connection and try again." >&2; exit 1; }

# The build switches the pass lock on in this file. Put it back even if the build is stopped halfway.
CONFIG=src/services/license/config.json
SAVED=$(mktemp)
cp "$CONFIG" "$SAVED"
trap 'cp "$SAVED" "$CONFIG"; rm -f "$SAVED"' EXIT
trap 'exit 130' INT TERM

VERSION=$(node -p "require('./package.json').version")
INTEL="dist/InterviewNote-$VERSION-x64.dmg"
APPLE="dist/InterviewNote-$VERSION-arm64.dmg"

if [ ! -d node_modules ]; then
  echo "==> Installing packages"
  npm ci
fi

echo "==> Running tests"
LOG=$(mktemp)
npm test --silent >"$LOG" 2>&1 || { cat "$LOG"; echo "Tests failed, so nothing was built." >&2; exit 1; }
rm -f "$LOG"

echo "==> Building the public .dmg files"
rm -f "$INTEL" "$APPLE" # so an old file is never taken for the new one
node scripts/run-build.js --license=public --mac dmg --x64 --arm64 --publish never

echo "==> Checking"
for app in dist/mac dist/mac-arm64; do
  codesign --verify --deep --strict "$app/InterviewNote.app"
  node -e '
    const file = require("@electron/asar").extractFile(process.argv[1], "src/services/license/config.json");
    if (JSON.parse(file).enforced !== true) throw new Error("The pass lock is off in " + process.argv[1]);
  ' "$app/InterviewNote.app/Contents/Resources/app.asar"
done
for file in "$INTEL" "$APPLE"; do
  [ -f "$file" ] || { echo "Build failed: $file was not created" >&2; exit 1; }
done

echo "==> Done"
echo "Intel Macs:          $PWD/$INTEL"
echo "Apple Silicon Macs:  $PWD/$APPLE"
open -R "$INTEL" 2>/dev/null || true
