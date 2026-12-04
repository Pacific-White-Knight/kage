import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { platformKind } from './os';

/**
 * The Kage Server installer, which lets the server update itself. Windows only for now: an Inno
 * Setup installer with node.exe and the tray app beside the server. The Mac app comes later.
 */

/** Whether `root` (the install folder) came from the installer: node.exe and the tray app in it. */
export const installerFilesPresent = (root: string): boolean => platformKind() === 'windows'
  && fs.existsSync(path.join(root, 'node', 'node.exe'))
  && fs.existsSync(path.join(root, 'tray', 'KageServer.exe'));

/** The downloaded installer's file name for `version`. */
export const installerFileName = (version: string) => `Kage-Server-Setup-${version.replace(/[^\w.-]+/g, '_')}.exe`;

/**
 * Runs the installer silently, logging to `log`. Through `start`, so the installer isn't this
 * process's child: it stops the tray app and node (taskkill /T takes their child processes too)
 * before replacing the files.
 */
export const installerLaunch = (exe: string, log: string): ChildProcess => {
  const args = `start "" "${exe}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART "/LOG=${log}"`;
  return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${args}"`], {
    detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
  });
};
