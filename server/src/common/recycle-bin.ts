import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface IRecycleResult {
  path: string;
  ok: boolean;
  error?: string;
}

/**
 * Moves each path to the Windows Recycle Bin (SHFileOperation, no UI). Paths on drives without a
 * Recycle Bin (network shares, USB sticks) are refused rather than deleted for good, and so is a
 * file Windows won't move (open in a player, access denied). Results are in input order.
 */
const SCRIPT = String.raw`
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

export const recycleBinSend = async (paths: string[]): Promise<IRecycleResult[]> => {
  if (!paths.length) return [];
  if (process.platform !== 'win32') {
    return paths.map((filePath) => ({ path: filePath, ok: false, error: 'Moving files to the trash is only supported on Windows' }));
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-recycle-'));
  const listPath = path.join(dir, 'paths.json');
  const scriptPath = path.join(dir, 'recycle.ps1');
  try {
    fs.writeFileSync(listPath, JSON.stringify(paths), 'utf8');
    fs.writeFileSync(scriptPath, `﻿${SCRIPT}`, 'utf8');
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, listPath],
        { windowsHide: true, timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 },
        (err, out, errOut) => (err ? reject(new Error(errOut?.trim() || err.message)) : resolve(out)),
      );
    });
    const rows = JSON.parse(stdout.trim() || '[]') as Array<{ i: number; ok: boolean; error?: string }>;
    return paths.map((filePath, index) => {
      const row = rows.find((item) => item.i === index);
      if (!row) return { path: filePath, ok: false, error: 'No result from the Recycle Bin helper' };
      return row.ok ? { path: filePath, ok: true } : { path: filePath, ok: false, error: row.error || 'Could not move to the Recycle Bin' };
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
