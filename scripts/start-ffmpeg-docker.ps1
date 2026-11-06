$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$volumeLines = @()
foreach ($drive in Get-PSDrive -PSProvider FileSystem) {
  if ($drive.Name -notmatch '^[A-Z]$') { continue }
  $letter = $drive.Name.ToLowerInvariant()
  $src = "$($drive.Name):/"
  $mode = if ($letter -eq 'c') { 'rw' } else { 'ro' }
  $volumeLines += "      - `"${src}:/host/${letter}:${mode}`""
}
if (-not $volumeLines.Count) {
  throw 'No filesystem drives found to mount into the ffmpeg container.'
}

$override = @"
services:
  ffmpeg:
    volumes:
$($volumeLines -join "`n")
"@
$overridePath = Join-Path $root 'docker-compose.ffmpeg.override.yml'
Set-Content -Path $overridePath -Value $override -Encoding utf8
Write-Host "Mounting host drives into media-ninja-ffmpeg:"
$volumeLines | ForEach-Object { Write-Host $_ }

docker compose -f docker-compose.ffmpeg.yml -f docker-compose.ffmpeg.override.yml up -d --build
if ($LASTEXITCODE -ne 0) { throw 'docker compose failed to start media-ninja-ffmpeg' }

$muxers = docker exec media-ninja-ffmpeg ffmpeg -hide_banner -muxers 2>&1 | Out-String
if ($muxers -notmatch 'chromaprint') {
  throw 'jellyfin-ffmpeg started but the chromaprint muxer is missing'
}
Write-Host 'media-ninja-ffmpeg is ready (chromaprint muxer present)'
Write-Host 'Restart the Nest server if it is already running so it picks up the container.'
