import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { platformKind } from './os';

/**
 * The Kage Server installer, which lets the server update itself.
 * Windows: an Inno Setup installer (scripts/pack-server.ps1) with node.exe and the tray app beside
 * the server. Mac: Kage-Server.dmg holding Kage Server.app (scripts/mac/pack-server-mac.sh), with
 * node and the server in Contents/Resources/kage and the menu-bar app in Contents/MacOS.
 */

/** Whether `root` (the install folder) came from the installer: node and the tray / menu-bar app with it. */
export const installerFilesPresent = (root: string): boolean => {
  const kind = platformKind();
  if (kind === 'windows') {
    return fs.existsSync(path.join(root, 'node', 'node.exe')) && fs.existsSync(path.join(root, 'tray', 'KageServer.exe'));
  }
  if (kind === 'mac') {
    return fs.existsSync(path.join(root, 'node', 'node')) && fs.existsSync(path.join(root, '..', '..', 'MacOS', 'KageServer'));
  }
  return false;
};

/** The downloaded installer's file name for `version`. */
export const installerFileName = (version: string) => {
  const v = version.replace(/[^\w.-]+/g, '_');
  return platformKind() === 'mac' ? `Kage-Server-${v}.dmg` : `Kage-Server-Setup-${v}.exe`;
};

/** Whether a file in the updates folder is a downloaded installer (removed after an update). */
export const installerFileIs = (name: string) => /^Kage-Server-(Setup-)?[\w.-]+\.(exe|dmg)$/.test(name);

/**
 * Mac: replaces the running Kage Server.app with the one in the disk image, then opens it.
 * Detached from the server, which it outlives: it checks the new app's signature (the same
 * developer as this one), quits the menu-bar app (which stops node), swaps the apps and opens the
 * new one. If anything fails before the swap, the old app is opened again.
 * Args: <dmg> <app> <menu-bar app's pid>. KAGE_UPDATE_NO_OPEN=1 (scripts/mac/app-check.sh): doesn't open it.
 */
export const MAC_UPDATE_SCRIPT = String.raw`
DMG="$1"; APP="$2"; PID="$3"
NEW="$APP.new"; OLD="$APP.old"; MNT=""
say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
detach() { if [ -n "$MNT" ]; then hdiutil detach -quiet "$MNT" || hdiutil detach -quiet -force "$MNT"; MNT=""; fi; }
reopen() { [ "$KAGE_UPDATE_NO_OPEN" = 1 ] || open "$APP"; }
fail() { say "FAILED: $*"; detach; rm -rf "$NEW"; reopen; exit 1; }
team() { codesign -dv "$1" 2>&1 | sed -n 's/^TeamIdentifier=//p'; }

say "Updating $APP from $DMG"
MNT="$(mktemp -d /tmp/kage-update.XXXXXX)" || fail "no temporary folder"
hdiutil attach -quiet -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$DMG" || fail "couldn't open the disk image"
[ -d "$MNT/Kage Server.app" ] || fail "no Kage Server.app in the disk image"
rm -rf "$NEW"
ditto "$MNT/Kage Server.app" "$NEW" || fail "couldn't copy the new app next to the old one"
detach
codesign --verify --deep --strict "$NEW" || fail "the new app's signature doesn't check out"
WAS="$(team "$APP")"; NOW="$(team "$NEW")"
if [ -n "$WAS" ] && [ "$WAS" != "not set" ] && [ "$WAS" != "$NOW" ]; then fail "the new app is signed by another developer"; fi

say "Stopping Kage Server (pid $PID)"
kill -TERM "$PID" 2>/dev/null
i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then say "Still running after 30 s: stopping it"; kill -KILL "$PID" 2>/dev/null; sleep 1; break; fi
  sleep 0.5
done

rm -rf "$OLD"
mv "$APP" "$OLD" || fail "couldn't move the old app aside"
if ! mv "$NEW" "$APP"; then mv "$OLD" "$APP"; fail "couldn't put the new app in place"; fi
rm -rf "$OLD"
say "Opening the new Kage Server"
reopen
say "Done"
`;

/**
 * Runs the installer without asking anything, logging to `log`, detached from this process: it
 * stops this server (Windows: the installer stops the tray app and node; Mac: the script quits the
 * menu-bar app, node's parent) before replacing the program files, then starts it again.
 */
export const installerLaunch = (file: string, log: string): ChildProcess => {
  if (platformKind() === 'mac') {
    // node runs at <app>/Contents/Resources/kage/node/node, started by the menu-bar app.
    const app = path.resolve(process.execPath, '../../../../..');
    const script = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kage-update-')), 'update.sh');
    fs.writeFileSync(script, MAC_UPDATE_SCRIPT);
    const out = fs.openSync(log, 'a');
    try {
      return spawn('/bin/sh', [script, file, app, String(process.ppid)], { detached: true, stdio: ['ignore', out, out] });
    } finally {
      fs.closeSync(out);
    }
  }
  const args = `start "" "${file}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART "/LOG=${log}"`;
  return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${args}"`], {
    detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
  });
};
