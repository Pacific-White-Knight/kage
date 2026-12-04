# Builds the Kage Server installer: release\Kage-Server-Setup.exe (Inno Setup, per-user, no admin).
# It holds its own node.exe, the built server and web UI, their production packages and the tray
# app (scripts\tray\MediaNinjaTray.cs, as KageServer.exe), which starts at sign-in and shows the
# address other devices connect to. ffmpeg isn't included: the tray says when it's missing.
#
#   powershell -File scripts\pack-server.ps1 [-Version 0.1.7] [-SkipBuild]
#
# Needs Inno Setup 6 (ISCC.exe on PATH or in its usual folders; GitHub's Windows runners have it).
# The node.exe it bundles is the same version as the node running this script, so the native
# packages (better-sqlite3, bcrypt, sharp) installed here match it.
param([string]$Version = '', [switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

if (-not $Version) { $Version = (Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version }

$iscc = @(
  (Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source),
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
  (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 (ISCC.exe) not found. Install it from https://jrsoftware.org/isinfo.php' }

if (-not $SkipBuild) {
  Write-Host '== Building server and web UI'
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
}

$out = Join-Path $repo 'release'
$stage = Join-Path $out 'kage-server'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force (Join-Path $stage 'server'), (Join-Path $stage 'web'), (Join-Path $stage 'kage-tv'), (Join-Path $stage 'node'), (Join-Path $stage 'tray') | Out-Null

Write-Host '== Staging'
Copy-Item -Recurse (Join-Path $repo 'server\dist') (Join-Path $stage 'server\dist')
Copy-Item -Recurse (Join-Path $repo 'server\assets') (Join-Path $stage 'server\assets')
Copy-Item (Join-Path $repo 'server\package.json') (Join-Path $stage 'server\package.json')
Copy-Item -Recurse (Join-Path $repo 'web\dist') (Join-Path $stage 'web\dist')
Copy-Item -Recurse (Join-Path $repo 'kage-tv\dist') (Join-Path $stage 'kage-tv\dist')
# What's new: the server shows the notes that came with it (server/src/updates/release-notes.service.ts).
Copy-Item -Recurse (Join-Path $repo 'release-notes') (Join-Path $stage 'release-notes')
$commit = (git -C $repo rev-parse --short HEAD 2>$null)
Set-Content -Encoding utf8 (Join-Path $stage 'VERSION.txt') "Kage Server $Version ($commit)"

Write-Host '== Production packages'
Push-Location (Join-Path $stage 'server')
npm install --omit=dev --no-fund --no-audit --no-package-lock
$installed = $LASTEXITCODE -eq 0
Pop-Location
if (-not $installed) { throw 'npm install --omit=dev failed' }

$nodeVersion = (node -v).Trim()
Write-Host "== node.exe $nodeVersion"
$zipName = "node-$nodeVersion-win-x64"
$zip = Join-Path $env:TEMP "$zipName.zip"
if (-not (Test-Path $zip)) { Invoke-WebRequest -Uri "https://nodejs.org/dist/$nodeVersion/$zipName.zip" -OutFile $zip }
$unzipped = Join-Path $env:TEMP "$zipName-unzipped"
if (Test-Path $unzipped) { Remove-Item -Recurse -Force $unzipped }
Expand-Archive -LiteralPath $zip -DestinationPath $unzipped
Copy-Item (Join-Path $unzipped "$zipName\node.exe") (Join-Path $stage 'node\node.exe')
Copy-Item (Join-Path $unzipped "$zipName\LICENSE") (Join-Path $stage 'node\LICENSE')
Remove-Item -Recurse -Force $unzipped

Write-Host '== Tray app'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$ico = Join-Path $repo 'desktop-electron\build\icon.ico'
$output = & $csc /nologo /codepage:65001 /optimize /target:winexe "/out:$(Join-Path $stage 'tray\KageServer.exe')" "/win32icon:$ico" "/resource:$ico,tray.ico" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $repo 'scripts\tray\MediaNinjaTray.cs') 2>&1
if ($LASTEXITCODE -ne 0) { $output | ForEach-Object { Write-Host "  $_" }; throw 'Tray app failed to compile' }

Write-Host "== Installer (Inno Setup: $iscc)"
& $iscc /Q "/DAppVersion=$Version" "/DSourceDir=$stage" "/DOutputDir=$out" "/DIconFile=$ico" (Join-Path $repo 'scripts\server-installer\kage-server.iss')
if ($LASTEXITCODE -ne 0) { throw 'Inno Setup failed' }
$setup = Join-Path $out 'Kage-Server-Setup.exe'
Write-Host "Installer: $setup ($([math]::Round((Get-Item $setup).Length / 1MB)) MB)"
