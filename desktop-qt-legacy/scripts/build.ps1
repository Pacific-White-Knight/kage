# Configures and builds desktop-qt with MSVC + Ninja.
#   powershell -File desktop-qt\scripts\build.ps1 [-Preset dev|release]
param([string]$Preset = 'dev')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'vsenv.ps1')
if (-not (Test-Path (Join-Path $root 'third_party\mpv\mpv.lib'))) {
  & (Join-Path $PSScriptRoot 'fetch-libmpv.ps1')
}
Push-Location $root
try {
  cmake --preset $Preset
  if ($LASTEXITCODE) { throw "cmake configure failed ($LASTEXITCODE)" }
  cmake --build --preset $Preset
  if ($LASTEXITCODE) { throw "build failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
}
