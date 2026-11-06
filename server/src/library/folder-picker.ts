import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const WINDOWS_PICKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms
[void][System.Windows.Forms.Application]::EnableVisualStyles()

$owner = New-Object System.Windows.Forms.Form
$owner.Text = 'Media Ninja'
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'FixedToolWindow'
$owner.StartPosition = 'CenterScreen'
$owner.Size = New-Object System.Drawing.Size(2, 2)
$owner.Opacity = 0
$owner.Show()
$owner.Activate()

$code = @'
using System;
using System.Runtime.InteropServices;

[ComImport]
[Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
public class MediaNinjaFileOpenDialog {}

[ComImport]
[Guid("42F85136-DB7E-439C-85F1-E4075D135FC8")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMediaNinjaFileOpenDialog {
  [PreserveSig] int Show(IntPtr parent);
  void SetFileTypes();
  void SetFileTypeIndex();
  void GetFileTypeIndex();
  void Advise();
  void Unadvise();
  void SetOptions(uint fos);
  void GetOptions();
  void SetDefaultFolder();
  void SetFolder();
  void GetFolder();
  void GetCurrentSelection();
  void SetFileName();
  void GetFileName();
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
  void SetOkButtonLabel();
  void SetFileNameLabel();
  void GetResult(out IMediaNinjaShellItem ppsi);
  void AddPlace();
  void SetDefaultExtension();
  void Close();
  void SetClientGuid();
  void ClearClientData();
  void SetFilter();
  void GetResults();
  void GetSelectedItems();
}

[ComImport]
[Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMediaNinjaShellItem {
  void BindToHandler();
  void GetParent();
  void GetDisplayName(uint sigdnName, out IntPtr ppszName);
  void GetAttributes();
  void Compare();
}

public static class MediaNinjaFolderPicker {
  [DllImport("ole32.dll")]
  private static extern int CoInitializeEx(IntPtr pvReserved, uint dwCoInit);

  [DllImport("ole32.dll")]
  private static extern void CoTaskMemFree(IntPtr pv);

  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);

  public static string Pick(string title, IntPtr owner) {
    CoInitializeEx(IntPtr.Zero, 2);
    if (owner != IntPtr.Zero) SetForegroundWindow(owner);
    IMediaNinjaFileOpenDialog dialog = (IMediaNinjaFileOpenDialog)new MediaNinjaFileOpenDialog();
    dialog.SetOptions(0x20 | 0x40 | 0x8);
    if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
    int hr = dialog.Show(owner);
    if (hr != 0) return "";
    IMediaNinjaShellItem item;
    dialog.GetResult(out item);
    IntPtr psz;
    item.GetDisplayName(0x80058000, out psz);
    string selected = Marshal.PtrToStringUni(psz);
    CoTaskMemFree(psz);
    return selected ?? "";
  }
}
'@

$path = ''
try {
  try {
    Add-Type -TypeDefinition $code -Language CSharp
    $path = [MediaNinjaFolderPicker]::Pick('Select a library folder', $owner.Handle)
  } catch {
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = 'Select a library folder'
    $dialog.ShowNewFolderButton = $true
    try { $dialog.UseDescriptionForTitle = $true } catch {}
    try { $dialog.AutoUpgradeEnabled = $true } catch {}
    $result = $dialog.ShowDialog($owner)
    if ($result -eq [System.Windows.Forms.DialogResult]::OK) { $path = $dialog.SelectedPath }
  }
  if ($path) { [Console]::Out.Write($path) }
} finally {
  $owner.Close()
  $owner.Dispose()
}
`;

const pathNormalize = (value: string): string | null => {
  const lines = value.replace(/\r/g, '').split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#<'));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const resolved = path.resolve(lines[i]);
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
    } catch {
      /* ignore invalid candidates */
    }
  }
  return null;
};

const execCapture = async (command: string, args: string[], extra?: { windowsHide?: boolean }) => {
  try {
    const { stdout } = await execFileAsync(command, args, {
      encoding: 'utf8',
      windowsHide: extra?.windowsHide ?? true,
    });
    return pathNormalize(String(stdout));
  } catch (err: unknown) {
    const error = err as { code?: string | number; stdout?: string; stderr?: string; status?: number };
    if (error.code === 'ENOENT') throw err;
    const stdout = pathNormalize(String(error.stdout || ''));
    if (stdout) return stdout;
    if (error.code === 1 || error.status === 1) return null;
    const stderr = String(error.stderr || '').trim();
    throw new Error(stderr || 'Could not open a folder picker');
  }
};

const pickWindows = async (): Promise<string | null> => {
  const encoded = Buffer.from(WINDOWS_PICKER_SCRIPT, 'utf16le').toString('base64');
  const args = ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded];
  for (const shell of ['pwsh.exe', 'powershell.exe']) {
    try {
      return await execCapture(shell, args, { windowsHide: true });
    } catch (err: unknown) {
      const error = err as { code?: string };
      if (error.code === 'ENOENT') continue;
      throw err;
    }
  }
  throw new Error('PowerShell is required to open a folder picker on Windows');
};

const pickMac = () => execCapture('osascript', [
  '-e', 'try',
  '-e', 'POSIX path of (choose folder with prompt "Select a library folder")',
  '-e', 'on error',
  '-e', 'return ""',
  '-e', 'end try',
]);

const pickLinux = async (): Promise<string | null> => {
  const attempts: Array<[string, string[]]> = [
    ['zenity', ['--file-selection', '--directory', '--title=Select a library folder']],
    ['kdialog', ['--getexistingdirectory', osHome()]],
    ['yad', ['--file-selection', '--directory', '--title=Select a library folder']],
  ];
  let lastMissing = true;
  for (const [command, args] of attempts) {
    try {
      return await execCapture(command, args);
    } catch (err: unknown) {
      const error = err as { code?: string };
      if (error.code === 'ENOENT') continue;
      lastMissing = false;
      throw err;
    }
  }
  if (lastMissing) {
    throw new Error('Install zenity or kdialog to open a folder picker, or type the folder path');
  }
  return null;
};

const osHome = () => process.env.HOME || '/';

export const folderPickNative = async (): Promise<string | null> => {
  if (process.platform === 'win32') return pickWindows();
  if (process.platform === 'darwin') return pickMac();
  return pickLinux();
};
