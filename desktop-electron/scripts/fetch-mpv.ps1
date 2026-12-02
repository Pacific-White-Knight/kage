# Downloads shinchiro's prebuilt mpv player (mpv-x86_64, the same builds desktop-qt-legacy's libmpv
# comes from) into desktop-electron/vendor/mpv (gitignored).
#   powershell -File desktop-electron\scripts\fetch-mpv.ps1 [-Tag latest]
# Pinned to the tested build; -Tag latest (or another release tag) to move on.
param([string]$Tag = '20261109')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$dest = Join-Path $root 'vendor\mpv'

$api = if ($Tag -eq 'latest') { 'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest' }
       else { "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/tags/$Tag" }
$headers = @{ 'User-Agent' = 'media-ninja-build' }
# CI: GitHub's anonymous API limit is per IP, and runners share IPs.
if ($env:GITHUB_TOKEN) { $headers.Authorization = "Bearer $env:GITHUB_TOKEN" }
$release = Invoke-RestMethod -Uri $api -Headers $headers
# The plain x86_64 build (not -v3, which needs AVX2-era CPUs).
$asset = $release.assets | Where-Object { $_.name -match '^mpv-x86_64-\d' } | Select-Object -First 1
if (-not $asset) { throw "No mpv-x86_64 asset in release $($release.tag_name)" }

$archive = Join-Path $env:TEMP $asset.name
Write-Host "Downloading $($asset.name)"
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $archive
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Force $dest | Out-Null
# 7-Zip when it's installed (GitHub's Windows runners), else Windows' bsdtar, which reads .7z
# on Windows 11.
$sevenZip = Get-Command 7z -ErrorAction SilentlyContinue
if ($sevenZip) { & $sevenZip.Source x $archive "-o$dest" -y | Out-Null }
else { & "$env:SystemRoot\System32\tar.exe" -xf $archive -C $dest }
if ($LASTEXITCODE -ne 0) { throw "Couldn't unpack $($asset.name)" }
Remove-Item $archive
if (-not (Test-Path (Join-Path $dest 'mpv.exe'))) { throw 'mpv.exe missing from the archive' }
Set-Content -Encoding ascii (Join-Path $dest 'VERSION') $release.tag_name
Write-Host "mpv $($release.tag_name) -> vendor\mpv"
