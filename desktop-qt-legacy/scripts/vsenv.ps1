# Loads the MSVC x64 build environment (cl, link, lib, Windows SDK) into the current PowerShell.
# Dot-source it:  . desktop-qt\scripts\vsenv.ps1
$ErrorActionPreference = 'Stop'
if ($env:VSCMD_ARG_TGT_ARCH -eq 'x64') { return }
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'MSVC x64 build tools not found (install Visual Studio Build Tools with "Desktop development with C++").' }
$vcvars = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
cmd /c "`"$vcvars`" >nul && set" | ForEach-Object {
  if ($_ -match '^([^=]+)=(.*)$') { Set-Item -Path "env:$($Matches[1])" -Value $Matches[2] }
}
