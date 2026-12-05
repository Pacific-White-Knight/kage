#!/bin/bash
# Builds Kage Server for Mac: release/Kage-Server.dmg, holding "Kage Server.app" (Apple silicon,
# macOS 14+). The Mac version of scripts/pack-server.ps1. The app holds its own node, the built
# server, web UI and TV UI, their production packages, and the menu-bar app
# (scripts/mac/KageServer.swift) that runs them. ffmpeg isn't included: the server downloads its own.
#
#   scripts/mac/pack-server-mac.sh [version] [--skip-build]
#
# Runs on a Mac with the Xcode command line tools (swiftc, codesign, notarytool) and node 24 (the
# node it bundles is the same version, so the native packages installed here match it).
#
# Signing, when these are set (the release workflow passes the organization's secrets), else ad hoc
# (runs on this Mac only):
#   MACOS_DEVELOPER_ID_APPLICATION_P12_BASE64, MACOS_DEVELOPER_ID_APPLICATION_P12_PASSWORD
# Notarizing too, when also set: APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID.
# Prints nothing personal (no certificate names): the repository's workflow logs are public.
set -euo pipefail

VERSION=""
SKIP_BUILD=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=true ;;
    *) VERSION="$arg" ;;
  esac
done

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO"
[ -n "$VERSION" ] || VERSION="$(node -p "require('./package.json').version")"
[ "$(uname -m)" = arm64 ] || { echo "Build on an Apple silicon Mac (the native packages are built for it)"; exit 1; }

OUT="$REPO/release"
WORK="$(mktemp -d)"
APP="$WORK/Kage Server.app"
KAGE="$APP/Contents/Resources/kage"
KEYCHAIN=""
KEYCHAINS_BEFORE=""
cleanup() {
  if [ -n "$KEYCHAIN" ]; then
    # shellcheck disable=SC2086
    [ -n "$KEYCHAINS_BEFORE" ] && security list-keychains -d user -s $KEYCHAINS_BEFORE || true
    security delete-keychain "$KEYCHAIN" 2>/dev/null || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

if [ "$SKIP_BUILD" = false ]; then
  echo "== Building server, web UI and TV UI"
  npm run build
fi

echo "== Staging Kage Server.app $VERSION"
mkdir -p "$APP/Contents/MacOS" "$KAGE/server" "$KAGE/web" "$KAGE/kage-tv" "$KAGE/node"
cp -R server/dist "$KAGE/server/dist"
cp -R server/assets "$KAGE/server/assets"
cp server/package.json "$KAGE/server/package.json"
cp -R web/dist "$KAGE/web/dist"
cp -R kage-tv/dist "$KAGE/kage-tv/dist"
# What's new: the server shows the notes that came with it (server/src/updates/release-notes.service.ts).
cp -R release-notes "$KAGE/release-notes"
echo "Kage Server $VERSION ($(git rev-parse --short HEAD))" > "$KAGE/VERSION.txt"
sed "s/__VERSION__/$VERSION/g" scripts/mac/Info.plist > "$APP/Contents/Info.plist"
printf 'APPL????' > "$APP/Contents/PkgInfo"

echo "== Production packages"
(cd "$KAGE/server" && npm install --omit=dev --no-fund --no-audit --no-package-lock --loglevel=error)

NODE_VERSION="$(node -v)"
echo "== node $NODE_VERSION"
NODE_NAME="node-$NODE_VERSION-darwin-arm64"
curl -fsSL -o "$WORK/$NODE_NAME.tar.gz" "https://nodejs.org/dist/$NODE_VERSION/$NODE_NAME.tar.gz"
curl -fsSL -o "$WORK/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
(cd "$WORK" && grep " $NODE_NAME.tar.gz\$" SHASUMS256.txt | shasum -a 256 -c - >/dev/null) || { echo "node download doesn't match nodejs.org's checksum"; exit 1; }
tar -xzf "$WORK/$NODE_NAME.tar.gz" -C "$WORK" "$NODE_NAME/bin/node" "$NODE_NAME/LICENSE"
cp "$WORK/$NODE_NAME/bin/node" "$KAGE/node/node"
cp "$WORK/$NODE_NAME/LICENSE" "$KAGE/node/LICENSE"

echo "== Menu-bar app"
swiftc -O -target arm64-apple-macos14 -o "$APP/Contents/MacOS/KageServer" scripts/mac/KageServer.swift

echo "== Icon"
swift scripts/mac/icon-render.swift "$WORK/AppIcon.iconset"
iconutil -c icns -o "$APP/Contents/Resources/AppIcon.icns" "$WORK/AppIcon.iconset"

# ---- signing ---------------------------------------------------------------------------------
IDENTITY="-"
if [ -n "${MACOS_DEVELOPER_ID_APPLICATION_P12_BASE64:-}" ]; then
  echo "== Signing with the Developer ID certificate"
  # A keychain of its own for this build, so codesign never waits on a keychain prompt.
  KEYCHAIN="$WORK/kage-sign.keychain-db"
  KEYCHAIN_PASSWORD="$(uuidgen)"
  KEYCHAINS_BEFORE="$(security list-keychains -d user | tr -d '"' | tr '\n' ' ')"
  security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  security set-keychain-settings -lut 3600 "$KEYCHAIN"
  security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  # Node's decoder, not base64(1): it skips the line breaks and spaces a pasted secret can have.
  node -e 'process.stdout.write(Buffer.from(process.env.MACOS_DEVELOPER_ID_APPLICATION_P12_BASE64, "base64"))' > "$WORK/cert.p12"
  [ "$(head -c 1 "$WORK/cert.p12" | od -An -tx1 | tr -d ' ')" = 30 ] || { echo "MACOS_DEVELOPER_ID_APPLICATION_P12_BASE64 isn't a base64 .p12 file"; exit 1; }
  security import "$WORK/cert.p12" -k "$KEYCHAIN" -P "${MACOS_DEVELOPER_ID_APPLICATION_P12_PASSWORD:-}" \
    -T /usr/bin/codesign -T /usr/bin/security >/dev/null
  rm -f "$WORK/cert.p12"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
  # shellcheck disable=SC2086
  security list-keychains -d user -s "$KEYCHAIN" $KEYCHAINS_BEFORE
  # The certificate's SHA-1, not its name (the name is a person's).
  IDENTITY="$(security find-identity -v -p codesigning "$KEYCHAIN" | awk '/Developer ID Application/ { print $2; exit }')"
  [ -n "$IDENTITY" ] || { echo "No Developer ID Application certificate in MACOS_DEVELOPER_ID_APPLICATION_P12_BASE64"; exit 1; }
else
  echo "== Signing ad hoc (no Developer ID certificate given): this build runs on this Mac only"
fi

sign() {
  if [ "$IDENTITY" = "-" ]; then
    codesign --force --sign - "$@"
  else
    codesign --force --options runtime --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" "$@"
  fi
}

# Every program and library inside first (node, the native packages, sharp's libvips), then the app.
count=0
while IFS= read -r -d '' file; do
  if file -b "$file" | grep -q '^Mach-O'; then
    if [ "$file" = "$KAGE/node/node" ]; then
      sign --entitlements scripts/mac/node.entitlements "$file"
    else
      sign "$file"
    fi
    count=$((count + 1))
  fi
done < <(find "$KAGE" -type f \( -perm -u+x -o -name '*.node' -o -name '*.dylib' -o -name '*.so' \) -print0)
echo "Signed $count programs and libraries inside"
sign "$APP"
codesign --verify --deep --strict "$APP"

echo "== Disk image"
mkdir -p "$OUT" "$WORK/dmg"
mv "$APP" "$WORK/dmg/"
ln -s /Applications "$WORK/dmg/Applications"
DMG="$OUT/Kage-Server.dmg"
rm -f "$DMG"
hdiutil create -quiet -volname "Kage Server" -srcfolder "$WORK/dmg" -fs HFS+ -format UDZO -ov "$DMG"
[ "$IDENTITY" = "-" ] || codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" "$DMG"

if [ "$IDENTITY" != "-" ] && [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_APP_SPECIFIC_PASSWORD:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ]; then
  echo "== Notarizing (Apple checks it; a few minutes)"
  if ! result="$(xcrun notarytool submit "$DMG" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" \
    --team-id "$APPLE_TEAM_ID" --wait --timeout 30m --output-format json 2>"$WORK/notary.err")"; then
    cat "$WORK/notary.err"
    # KAGE_NOTARIZE_OPTIONAL=1 (the branch check): carry on with a signed, not notarized build.
    if [ "${KAGE_NOTARIZE_OPTIONAL:-}" = 1 ]; then
      echo "::warning title=Not notarized::Apple didn't take the notarization request; the build is signed but not notarized"
      echo "== release/Kage-Server.dmg ($(du -h "$DMG" | cut -f1 | tr -d " ")), not notarized"
      exit 0
    fi
    exit 1
  fi
  status="$(printf '%s' "$result" | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).status")"
  id="$(printf '%s' "$result" | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).id")"
  echo "Notarization: $status"
  if [ "$status" != "Accepted" ]; then
    # Apple's list of what it refused (files in the app, no personal details).
    xcrun notarytool log "$id" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID" \
      | node -e "const l = JSON.parse(require('fs').readFileSync(0, 'utf8')); for (const i of l.issues || []) console.log('  ' + i.path + ': ' + i.message)"
    exit 1
  fi
  xcrun stapler staple -q "$DMG"
  echo "Stapled the ticket to the disk image"
else
  echo "== Not notarized (no Apple ID given)"
fi

echo "== release/Kage-Server.dmg ($(du -h "$DMG" | cut -f1 | tr -d " "))"
