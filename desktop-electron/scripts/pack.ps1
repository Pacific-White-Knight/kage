# Builds the per-user installer: dist\Kage-Setup-<version>.exe
#   powershell -File desktop-electron\scripts\pack.ps1 [-ServerUrl <address>] [-Version 0.1.7]
# No address is built in by default: the app finds a server on this PC or the network, or asks
# (src/servers.js, src/connect/). -ServerUrl pre-sets one (server.url next to the exe), which the
# connect page can still change. -Version overrides package.json's version for this build only
# (CI: one version per build, so Windows' installed-apps list tells builds apart).
param([string]$ServerUrl = '', [string]$Version = '')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
Set-Location $here
# Electron started from a VS Code / Electron-hosted shell would run as plain Node.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

if (-not (Test-Path (Join-Path $here 'vendor\mpv\mpv.exe'))) {
  & (Join-Path $PSScriptRoot 'fetch-mpv.ps1')
}
# Always written (the installer includes it): empty = no pre-set server.
Set-Content -LiteralPath (Join-Path $here 'build\server.url') -Value $ServerUrl.Trim().TrimEnd('/') -NoNewline
if ($ServerUrl) { Write-Host "Pre-set server: $ServerUrl" } else { Write-Host 'No pre-set server: the app finds one or asks on first launch.' }

$builderArgs = @('--win', 'nsis', '--publish', 'never')
if ($Version) { $builderArgs += "--config.extraMetadata.version=$Version" }
npx electron-builder @builderArgs
if ($LASTEXITCODE -ne 0) { throw 'electron-builder failed' }
$installer = Get-ChildItem (Join-Path $here 'dist') -Filter 'Kage-Setup-*.exe' | Sort-Object LastWriteTime | Select-Object -Last 1
Write-Host "Installer: $($installer.FullName) ($([math]::Round($installer.Length / 1MB)) MB)"
