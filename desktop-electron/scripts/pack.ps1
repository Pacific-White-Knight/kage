# Builds the per-user installer: dist\Kage-Setup-<version>.exe
#   powershell -File desktop-electron\scripts\pack.ps1 [-ServerUrl http://192.168.1.100:18470]
param([string]$ServerUrl = 'http://192.168.1.100:18470')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
Set-Location $here
# Electron started from a VS Code / Electron-hosted shell would run as plain Node.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

if (-not (Test-Path (Join-Path $here 'vendor\mpv\mpv.exe'))) {
  & (Join-Path $PSScriptRoot 'fetch-mpv.ps1')
}
Set-Content -LiteralPath (Join-Path $here 'build\server.url') -Value $ServerUrl.Trim().TrimEnd('/') -NoNewline
Write-Host "The app will connect to $ServerUrl"

npx electron-builder --win nsis
if ($LASTEXITCODE -ne 0) { throw 'electron-builder failed' }
$installer = Get-ChildItem (Join-Path $here 'dist') -Filter 'Kage-Setup-*.exe' | Sort-Object LastWriteTime | Select-Object -Last 1
Write-Host "Installer: $($installer.FullName) ($([math]::Round($installer.Length / 1MB)) MB)"
