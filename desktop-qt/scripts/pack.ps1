# Builds the Windows installer:
#   release build -> staging folder (exe, Qt via windeployqt, libmpv, VC++ runtime, server.url)
#   -> Inno Setup -> desktop-qt\build\installer\MediaNinja-Setup-<version>.exe
#
#   powershell -File desktop-qt\scripts\pack.ps1 [-ServerUrl http://192.168.1.100:18470]
# Needs Inno Setup 6 (winget install JRSoftware.InnoSetup --scope user).
param([string]$ServerUrl = 'http://192.168.1.100:18470')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$repo = Split-Path $root -Parent
$qt = if ($env:QT_DIR) { $env:QT_DIR } else { 'C:\Qt\6.8.3\msvc2022_64' }
$version = (Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version

. (Join-Path $PSScriptRoot 'vsenv.ps1')
& (Join-Path $PSScriptRoot 'build.ps1') -Preset release

$stage = Join-Path $root 'build\package\app'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null
Copy-Item (Join-Path $root 'build\release\media-ninja-qt.exe') $stage
Copy-Item (Join-Path $root 'third_party\mpv\libmpv-2.dll') $stage

# Qt: DLLs, platform/image plugins, QML modules (QtWebEngine, QtWebChannel), QtWebEngineProcess
# and its resources/locales. No software-OpenGL fallback (Qt Quick runs on Direct3D 11).
& "$qt\bin\windeployqt.exe" --release --no-opengl-sw --qmldir (Join-Path $root 'resources\qml') (Join-Path $stage 'media-ninja-qt.exe')
if ($LASTEXITCODE) { throw "windeployqt failed ($LASTEXITCODE)" }

# Visual C++ runtime next to the exe, so the target PC needs nothing installed first.
$crt = Get-ChildItem (Join-Path $env:VCToolsRedistDir 'x64') -Directory -Filter 'Microsoft.VC*.CRT' | Select-Object -First 1
if (-not $crt) { throw "VC++ runtime not found under $env:VCToolsRedistDir" }
Copy-Item (Join-Path $crt.FullName '*.dll') $stage

# The server this install talks to (the app reads server.url next to the exe).
Set-Content -Encoding ascii (Join-Path $stage 'server.url') $ServerUrl

$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 not found (winget install JRSoftware.InnoSetup --scope user)' }
$out = Join-Path $root 'build\installer'
& $iscc /Q "/DAppVersion=$version" "/DSourceDir=$stage" "/DOutputDir=$out" "/DIconFile=$(Join-Path $root 'resources\icons\icon.ico')" (Join-Path $root 'installer\media-ninja-qt.iss')
if ($LASTEXITCODE) { throw "Inno Setup failed ($LASTEXITCODE)" }

$setup = Get-Item (Join-Path $out "MediaNinja-Setup-$version.exe")
$size = (Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ("Installer: {0} ({1:N0} MB; installs {2:N0} MB) -> {3}" -f $setup.FullName, ($setup.Length / 1MB), ($size / 1MB), $ServerUrl)
