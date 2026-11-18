$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
Set-Location $here

$url = if ($env:MEDIA_NINJA_URL) { $env:MEDIA_NINJA_URL.Trim().TrimEnd('/') } else { 'http://192.168.1.100:18470' }
Set-Content -LiteralPath (Join-Path $here 'server.url') -Value $url -NoNewline
Write-Host "Desktop client will connect to $url"

python (Join-Path $here 'scripts\make-icons.py')
if ($LASTEXITCODE -ne 0) { throw 'make-icons.py failed' }

$env:ELECTRON_PACK = '1'
npm run build
if ($LASTEXITCODE -ne 0) { throw 'electron-vite build failed' }

npx electron-builder --win nsis dir
if ($LASTEXITCODE -ne 0) { throw 'electron-builder failed' }

$release = Join-Path $here 'release'
Write-Host ''
Write-Host "Installer  $(Join-Path $release 'Media Ninja Setup 0.1.0.exe')"
Write-Host "Folder     $(Join-Path $release 'win-unpacked')"
Write-Host "Copy either to the other PC. Edit server.url next to the exe to change the backend."
