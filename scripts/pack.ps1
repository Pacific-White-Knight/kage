$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$stage = Join-Path $root 'release\media-ninja'
$zip = Join-Path $root "release\media-ninja-$version-win-x64.zip"

Write-Host "Building server + web..."
npm run build
if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }

if (Test-Path -LiteralPath (Join-Path $root 'release')) {
  Remove-Item -LiteralPath (Join-Path $root 'release') -Recurse -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'server') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'web') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'kage-tv') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'scripts') | Out-Null

Copy-Item -LiteralPath (Join-Path $root 'server\dist') -Destination (Join-Path $stage 'server\dist') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'server\package.json') -Destination (Join-Path $stage 'server\package.json')
Copy-Item -LiteralPath (Join-Path $root 'server\assets') -Destination (Join-Path $stage 'server\assets') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'web\dist') -Destination (Join-Path $stage 'web\dist') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'kage-tv\dist') -Destination (Join-Path $stage 'kage-tv\dist') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'scripts\start-backend.ps1') -Destination (Join-Path $stage 'scripts\start-backend.ps1')
Copy-Item -LiteralPath (Join-Path $root 'scripts\install-backend-autostart.ps1') -Destination (Join-Path $stage 'scripts\install-backend-autostart.ps1')
Copy-Item -LiteralPath (Join-Path $root 'scripts\uninstall-backend-autostart.ps1') -Destination (Join-Path $stage 'scripts\uninstall-backend-autostart.ps1')
Set-Content -LiteralPath (Join-Path $stage 'VERSION') -Value $version -NoNewline
Set-Content -LiteralPath (Join-Path $stage 'start.cmd') -Value @(
  '@echo off'
  'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\start-backend.ps1"'
)

Write-Host 'Installing production Node dependencies (better-sqlite3, bcrypt, Nest)...'
Set-Location (Join-Path $stage 'server')
npm install --omit=dev --no-fund --no-audit
if ($LASTEXITCODE -ne 0) { throw 'npm install --omit=dev failed' }

Set-Location $root
Write-Host "Zipping $zip"
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal

Write-Host ''
Write-Host "Folder  $stage"
Write-Host "Zip     $zip"
Write-Host 'Extract on the target PC, then run scripts\install-backend-autostart.ps1 from that folder.'
Write-Host 'Needs Node 20+ and a full ffmpeg on PATH. Library data stays in %APPDATA%\media-ninja.'
