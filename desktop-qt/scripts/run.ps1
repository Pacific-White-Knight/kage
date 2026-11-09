# Runs the dev build with Qt's DLLs on PATH (no windeployqt needed while developing).
#   powershell -File desktop-qt\scripts\run.ps1 [app args...]
#   e.g.  run.ps1 --play "Y:\series\...\episode.mkv"      run.ps1 --hdr-info
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$qt = if ($env:QT_DIR) { $env:QT_DIR } else { 'C:\Qt\6.8.3\msvc2022_64' }
$env:PATH = "$qt\bin;$env:PATH"
$exe = Join-Path $root 'build\dev\media-ninja-qt.exe'
if (-not (Test-Path $exe)) { throw "Not built yet: run desktop-qt\scripts\build.ps1" }
& $exe @args
exit $LASTEXITCODE
