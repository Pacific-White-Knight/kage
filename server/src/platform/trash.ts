import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { platformKind, trashName } from './os';

export interface ITrashResult {
  path: string;
  ok: boolean;
  error?: string;
}

/**
 * Windows: moves each path to the Recycle Bin (SHFileOperation, no UI). Paths on drives without a
 * Recycle Bin (network shares, USB sticks) are refused rather than deleted for good, and so is a
 * file Windows won't move (open in a player, access denied). Results are in input order.
 */
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MnRecycleBin {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SHFILEOPSTRUCT {
    public IntPtr hwnd;
    public uint wFunc;
    public string pFrom;
    public string pTo;
    public ushort fFlags;
    public bool fAnyOperationsAborted;
    public IntPtr hNameMappings;
    public string lpszProgressTitle;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHFileOperation(ref SHFILEOPSTRUCT op);
  // FO_DELETE with FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_NOCONFIRMMKDIR.
  public static int Send(string path) {
    var op = new SHFILEOPSTRUCT { wFunc = 3, pFrom = path + "\0", fFlags = 0x0040 | 0x0010 | 0x0004 | 0x0400 | 0x0200 };
    return SHFileOperation(ref op);
  }
}
'@
$paths = Get-Content -LiteralPath $args[0] -Raw -Encoding UTF8 | ConvertFrom-Json
$out = @()
$i = 0
foreach ($p in @($paths)) {
  $row = @{ i = $i; ok = $false; error = '' }
  try {
    $root = [System.IO.Path]::GetPathRoot($p)
    if (-not $root -or $root.StartsWith('\\')) { throw 'Network share: no Recycle Bin, delete it in Windows' }
    $drive = New-Object System.IO.DriveInfo($root)
    if ($drive.DriveType -ne 'Fixed') { throw "Drive $root has no Recycle Bin, delete it in Windows" }
    $code = [MnRecycleBin]::Send($p)
    if ($code -ne 0) { throw ('Windows could not move it (code 0x{0:X}); is it open in a player?' -f $code) }
    if (Test-Path -LiteralPath $p) { throw 'File is still on disk; is it open in a player?' }
    $row.ok = $true
  } catch {
    $row.error = "$_"
  }
  $out += $row
  $i += 1
}
ConvertTo-Json -InputObject @($out) -Compress
`;

/**
 * Mac: moves each path to the Trash with NSFileManager (JavaScript for Automation), the same call
 * Finder makes, without asking to control Finder. A disk with no Trash (most network volumes)
 * refuses, so nothing is deleted for good. Results are in input order.
 * The error comes back through `$()`: a `Ref()` there crashes osascript (segmentation fault) when
 * the move fails, as it does for a file that's already gone (macOS 26).
 */
const MAC_SCRIPT = String.raw`
ObjC.import('Foundation');
function run(argv) {
  const text = $.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null).js;
  const fm = $.NSFileManager.defaultManager;
  return JSON.stringify(JSON.parse(text).map((p, i) => {
    let message = 'The Mac could not move it to the Trash (a network volume, or open in a player?)';
    try {
      const error = $();
      const ok = fm.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(p), null, error);
      if (ok && !fm.fileExistsAtPath(p)) return { i: i, ok: true };
      if (!error.isNil()) message = error.localizedDescription.js;
    } catch (e) {
      message = 'The Mac could not move it to the Trash: ' + e;
    }
    return { i: i, ok: false, error: message };
  }));
}
`;

const helperRun = async (paths: string[], scriptName: string, script: string, command: (scriptPath: string, listPath: string) => [string, string[]]) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kage-trash-'));
  const listPath = path.join(dir, 'paths.json');
  const scriptPath = path.join(dir, scriptName);
  try {
    fs.writeFileSync(listPath, JSON.stringify(paths), 'utf8');
    fs.writeFileSync(scriptPath, script, 'utf8');
    const [bin, args] = command(scriptPath, listPath);
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(bin, args, { windowsHide: true, timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 },
        (err, out, errOut) => (err ? reject(new Error(errOut?.trim() || err.message)) : resolve(out)));
    });
    return JSON.parse(stdout.trim() || '[]') as Array<{ i: number; ok: boolean; error?: string }>;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** Moves each path to this machine's Recycle Bin / Trash. Results are in input order. */
export const trashSend = async (paths: string[]): Promise<ITrashResult[]> => {
  if (!paths.length) return [];
  const kind = platformKind();
  const name = trashName(kind);
  if (kind === 'linux') {
    return paths.map((filePath) => ({ path: filePath, ok: false, error: 'Moving files to the Trash isn\'t supported on Linux yet' }));
  }
  let rows: Array<{ i: number; ok: boolean; error?: string }>;
  try {
    rows = kind === 'windows'
      ? await helperRun(paths, 'recycle.ps1', `﻿${WINDOWS_SCRIPT}`, (script, list) => [
        'powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, list],
      ])
      : await helperRun(paths, 'trash.js', MAC_SCRIPT, (script, list) => ['osascript', ['-l', 'JavaScript', script, list]]);
  } catch (err) {
    // The helper itself failed, maybe partway: a file no longer on disk was moved, the rest stay.
    const reason = err instanceof Error ? err.message : String(err);
    return paths.map((filePath) => (fs.existsSync(filePath)
      ? { path: filePath, ok: false, error: `The ${name} helper failed: ${reason}` }
      : { path: filePath, ok: true }));
  }
  return paths.map((filePath, index) => {
    const row = rows.find((item) => item.i === index);
    if (!row) return { path: filePath, ok: false, error: `No result from the ${name} helper` };
    return row.ok ? { path: filePath, ok: true } : { path: filePath, ok: false, error: row.error || `Could not move to the ${name}` };
  });
};
