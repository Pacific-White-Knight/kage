#!/bin/bash
# Checks a built Kage-Server.dmg on the Mac runner (.github/workflows/mac-check.yml): Gatekeeper
# accepts it, the app inside is whole, and the server starts from it with the node it brings, in a
# throwaway data folder on a port of its own (so a Kage Server on this Mac isn't touched). The
# menu-bar app isn't opened: it would add itself to this Mac's login items.
#   scripts/mac/app-check.sh release/Kage-Server.dmg
set -uo pipefail

DMG="$1"
failed=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1${2:+  ($2)}"; failed=$((failed + 1)); }

MNT="$(mktemp -d)"
DATA="$(mktemp -d)"
PORT=18571
SERVER=""
cleanup() {
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null && wait "$SERVER" 2>/dev/null
  hdiutil detach -quiet "$MNT" 2>/dev/null || hdiutil detach -quiet -force "$MNT" 2>/dev/null
  rm -rf "$DATA"
}
trap cleanup EXIT

notarized=false
if xcrun stapler validate -q "$DMG" 2>/dev/null; then notarized=true; fi
if $notarized; then
  spctl -a -t open --context context:primary-signature "$DMG" 2>/dev/null && pass "Gatekeeper accepts the disk image" || fail "Gatekeeper accepts the disk image"
else
  echo "NOTE  not notarized: Gatekeeper checks skipped"
fi

hdiutil attach -quiet -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$DMG" || { fail "the disk image opens"; exit 1; }
APP="$MNT/Kage Server.app"
KAGE="$APP/Contents/Resources/kage"
[ -L "$MNT/Applications" ] && pass "the disk image has the Applications shortcut" || fail "the disk image has the Applications shortcut"
codesign --verify --deep --strict "$APP" 2>/dev/null && pass "the app's signature is whole" || fail "the app's signature is whole"
if $notarized; then
  spctl -a -t exec "$APP" 2>/dev/null && pass "Gatekeeper accepts the app" || fail "Gatekeeper accepts the app"
fi
file -b "$APP/Contents/MacOS/KageServer" | grep -q arm64 && pass "menu-bar app built for Apple silicon" || fail "menu-bar app built for Apple silicon"
[ -f "$APP/Contents/Resources/AppIcon.icns" ] && pass "app icon" || fail "app icon"
NODE="$KAGE/node/node"
"$NODE" -e "process.exit(process.versions.node.split('.')[0] === '24' ? 0 : 1)" && pass "its node runs ($("$NODE" -v))" || fail "its node runs"

# The server knows it came from the app: it updates itself (platform/install, updates/update-feed).
kind="$(cd "$KAGE/server" && "$NODE" -e "
  const { installDetect } = require('./dist/updates/update-feed');
  const { installerFilesPresent } = require('./dist/platform/install');
  const found = installDetect(process.cwd(), installerFilesPresent);
  console.log(found.kind + ' ' + found.version);
")"
case "$kind" in installer\ *) pass "the server sees the app install ($kind)" ;; *) fail "the server sees the app install" "$kind" ;; esac

# Started like the menu-bar app starts it.
(cd "$KAGE/server" && KAGE_DATA="$DATA" KAGE_PORT="$PORT" KAGE_FFMPEG_DOWNLOAD=0 NODE_ENV=production \
  exec "$NODE" dist/main.js > "$DATA/server.log" 2>&1) &
SERVER=$!
health=""
for _ in $(seq 1 60); do
  health="$(curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null)" && break
  kill -0 "$SERVER" 2>/dev/null || break
  sleep 1
done
if echo "$health" | grep -q '"ok":true'; then
  pass "the server starts and answers ($health)"
else
  fail "the server starts and answers"
  echo "---- the end of its log"
  tail -40 "$DATA/server.log" | sed "s#$HOME#~#g"
fi
page="$(curl -fsS "http://127.0.0.1:$PORT/" 2>/dev/null | head -c 2000)"
echo "$page" | grep -qi '<html' && pass "it serves the web UI" || fail "it serves the web UI"
tv="$(curl -fsS "http://127.0.0.1:$PORT/tv/" 2>/dev/null | head -c 2000)"
echo "$tv" | grep -qi '<html' && pass "it serves the TV UI" || fail "it serves the TV UI"

echo
if [ "$failed" -gt 0 ]; then echo "$failed check(s) failed"; exit 1; fi
echo "All checks passed"
