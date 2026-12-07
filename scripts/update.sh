#!/bin/bash
# Argon updater – run by the "Update" button in Settings › About (or by hand).
#  1. installs the newest Electron (= newest Chromium security fixes) and library fixes
#  2. rebuilds Argon into dist/mac-arm64/Argon.app and signs it for this Mac
#  3. starts the new build in a throwaway profile and runs its self-test
# If anything fails, package.json is restored and the installed Argon is untouched.
# Prints "STEP …" lines for the progress display, then "READY <electron> <chromium>" or "FAIL <reason>".
set -uo pipefail
SRC="${ARGON_SRC:-$(cd "$(dirname "$0")/.." && pwd)}"
export PATH="$HOME/.local/node/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
cd "$SRC" || { echo "FAIL Argon's source folder is missing"; exit 1; }
command -v npm >/dev/null || { echo "FAIL Node.js wasn't found (expected in ~/.local/node)"; exit 1; }

cp package.json .update-package.json.bak
cp package-lock.json .update-lock.json.bak 2>/dev/null || true
restore() {
  mv -f .update-package.json.bak package.json
  [ -f .update-lock.json.bak ] && mv -f .update-lock.json.bak package-lock.json
  npm install --no-audit --no-fund >/dev/null 2>&1
}
fail() { echo "FAIL $*"; restore; exit 1; }

echo "STEP Downloading the newest Chromium engine…"
npm install --save-dev electron@latest --no-audit --no-fund || fail "Couldn't download the new engine (offline?)"
echo "STEP Updating the ad-blocker and extension libraries…"
npm update --no-audit --no-fund || fail "Couldn't update the libraries"

echo "STEP Building Argon (about a minute)…"
rm -rf dist/mac-arm64
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir || fail "The build failed"
codesign --force --deep -s - dist/mac-arm64/Argon.app || fail "Couldn't sign the new build"

echo "STEP Testing the new version…"
T="$(mktemp -d)"
ARGON_TEST="$T" ARGON_SELFTEST=1 dist/mac-arm64/Argon.app/Contents/MacOS/Argon >"$T/log" 2>&1 &
pid=$!
for _ in $(seq 1 150); do [ -f "$T/selftest.json" ] && break; kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill "$pid" 2>/dev/null
cat "$T/selftest.json" 2>/dev/null; echo
grep -q '"ok":true' "$T/selftest.json" 2>/dev/null || fail "The new version didn't pass its self-test, so it wasn't installed"
rm -rf "${T:?}"

rm -f .update-package.json.bak .update-lock.json.bak
EV="$(node -p 'require("./node_modules/electron/package.json").version')"
echo "READY $EV"
