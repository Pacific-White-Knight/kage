# Downloads shinchiro's prebuilt libmpv (mpv-dev-x86_64) into desktop-qt/third_party/mpv and
# makes the MSVC import library (mpv.lib) from libmpv-2.dll's exports.
#   powershell -File desktop-qt\scripts\fetch-libmpv.ps1 [-Tag 20261109]
param([string]$Tag = 'latest')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$dest = Join-Path $root 'third_party\mpv'

$api = if ($Tag -eq 'latest') { 'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest' }
       else { "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/tags/$Tag" }
$release = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'media-ninja-build' }
# The plain x86_64 build (not -v3, which needs AVX2-era CPUs).
$asset = $release.assets | Where-Object { $_.name -match '^mpv-dev-x86_64-\d' } | Select-Object -First 1
if (-not $asset) { throw "No mpv-dev-x86_64 asset in release $($release.tag_name)" }

$archive = Join-Path $env:TEMP $asset.name
Write-Host "Downloading $($asset.name)"
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $archive
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Force $dest | Out-Null
# Windows' bsdtar reads .7z.
& "$env:SystemRoot\System32\tar.exe" -xf $archive -C $dest
Remove-Item $archive

. (Join-Path $PSScriptRoot 'vsenv.ps1')
$dll = Join-Path $dest 'libmpv-2.dll'
$def = Join-Path $dest 'mpv.def'
$exports = & dumpbin /exports $dll | ForEach-Object { if ($_ -match '^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+(mpv_\w+)') { $Matches[1] } }
if (-not $exports) { throw 'No mpv_* exports found in libmpv-2.dll' }
@('LIBRARY libmpv-2', 'EXPORTS') + $exports | Set-Content -Encoding ascii $def
$implib = Join-Path $dest 'mpv.lib'
& lib /nologo "/def:$def" "/out:$implib" /machine:x64
if (-not (Test-Path $implib)) { throw 'lib.exe did not produce mpv.lib' }
Set-Content -Encoding ascii (Join-Path $dest 'VERSION') $release.tag_name
Write-Host "libmpv $($release.tag_name): $($exports.Count) exports -> third_party\mpv\mpv.lib"
