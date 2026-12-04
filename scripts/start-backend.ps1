param(
  [string]$NodeExe
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root 'server'
$main = Join-Path $server 'dist\main.js'
# The data folder (server/src/config/data-dir.ts): %APPDATA%\Kage Server, moved there from
# %APPDATA%\media-ninja (its name before the rename to Kage) here, before the log is opened in it.
$dataDir = $env:KAGE_DATA
if (-not $dataDir) { $dataDir = $env:MEDIA_NINJA_DATA }
if (-not $dataDir) {
  $dataDir = Join-Path $env:APPDATA 'Kage Server'
  $legacy = Join-Path $env:APPDATA 'media-ninja'
  if (-not (Test-Path -LiteralPath $dataDir) -and (Test-Path -LiteralPath $legacy)) {
    try { Move-Item -LiteralPath $legacy -Destination $dataDir } catch { $dataDir = $legacy }
  }
}
$logDir = Join-Path $dataDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'server.log'

function Write-Log([string]$message) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
  Add-Content -LiteralPath $log -Value $line
}

function Test-PortOpen([int]$port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $client.Connect('127.0.0.1', $port)
    $open = $client.Connected
    $client.Close()
    return $open
  } catch {
    return $false
  }
}

$port = 18470
$configFile = Join-Path $dataDir 'config.json'
if (Test-Path -LiteralPath $configFile) {
  try {
    $parsed = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
    if ($parsed.port) { $port = [int]$parsed.port }
  } catch { }
}

if (Test-PortOpen $port) {
  Write-Log "port $port already in use; leaving the existing server alone"
  exit 0
}

if (-not (Test-Path -LiteralPath $main)) {
  Write-Log "missing $main — unpack a release (npm run pack) or run npm run build in the repo"
  exit 1
}

if (-not $NodeExe) {
  $found = Get-Command node -ErrorAction SilentlyContinue
  if ($found) { $NodeExe = $found.Source }
}
if (-not $NodeExe -or -not (Test-Path -LiteralPath $NodeExe)) {
  foreach ($candidate in @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe')
  )) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
      $NodeExe = $candidate
      break
    }
  }
}
if (-not $NodeExe -or -not (Test-Path -LiteralPath $NodeExe)) {
  Write-Log 'could not find node.exe'
  exit 1
}

if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 5MB) {
  Move-Item -LiteralPath $log -Destination ($log + '.old') -Force
}

$env:NODE_ENV = 'production'
Set-Location $server
# Restarted after a crash, unless it was stopped on purpose (backend-prod.ps1 stop / deploy writes
# the stop flag) or keeps crashing (5 times within 10 minutes).
$stopFlag = Join-Path $env:LOCALAPPDATA 'Kage Server\stop.flag'
$crashes = @()
while ($true) {
  Write-Log "starting $NodeExe $main"
  & $NodeExe $main *>> $log
  $code = $LASTEXITCODE
  Write-Log "server exited with code $code"
  if ($code -eq 0 -or (Test-Path -LiteralPath $stopFlag)) { exit $code }
  $now = Get-Date
  $crashes = @($crashes | Where-Object { ($now - $_).TotalMinutes -lt 10 }) + $now
  if ($crashes.Count -ge 5) {
    Write-Log 'crashed 5 times in 10 minutes; not restarting again'
    exit $code
  }
  Start-Sleep -Seconds 5
  if (Test-Path -LiteralPath $stopFlag) { exit $code }
  if (Test-PortOpen $port) {
    Write-Log "port $port taken while restarting; leaving it"
    exit $code
  }
}
