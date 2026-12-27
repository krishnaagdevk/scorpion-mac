#!/usr/bin/env bash
# Builds the latest public InterviewNote-Setup.exe from the code in this folder.
# Run it from Git Bash:  ./build-installer.sh
set -euo pipefail
cd "$(dirname "$0")"

OUT=dist/InterviewNote-Setup.exe

echo "==> Running tests"
npm test --silent

echo "==> Building the public installer"
rm -f "$OUT" dist/*.nsis.7z # leftovers from a failed build break the next one
node scripts/run-build.js --license=public --win nsis --publish never

[ -f "$OUT" ] || { echo "Build failed: $OUT was not created" >&2; exit 1; }
echo "==> Done: $(pwd -W 2>/dev/null || pwd)/$OUT"
ls -lh "$OUT"
