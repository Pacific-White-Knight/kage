# Production backend on this PC: a copy of the built server + web UI in
# %LOCALAPPDATA%\Kage Server\current, started by the "Kage Server" task when you log in.
# Development in the repo (npm run dev, server/dist) never touches it. Same data folder
# (%APPDATA%\Kage Server) and port, so stop it while developing.
# The task runs current\tray\KageServer.exe (scripts\tray\KageServer.cs, compiled on deploy):
# a tray icon that keeps node running with no console window.
#
# Before the rename to Kage this lived in %LOCALAPPDATA%\MediaNinja with the "Media Ninja Server"
# task. Stop also stops that copy; the first deploy removes its task (the folder is left to delete).
#
#   powershell -File scripts\backend-prod.ps1 deploy     build, copy, restart; back to the previous version if it won't start
#   powershell -File scripts\backend-prod.ps1 rollback   swap back to the previous version
#   powershell -File scripts\backend-prod.ps1 stop       stop it (before running the dev server)
#   powershell -File scripts\backend-prod.ps1 start      start it (registers the login task if needed)
#   powershell -File scripts\backend-prod.ps1 status     what's running and which version
#
# Root npm scripts: server:deploy, server:rollback, server:stop, server:start, server:status.
#   (prepare [-SkipBuild]: only builds and stages the next version, for testing the deploy steps)
param(
  [Parameter(Mandatory = $true)][ValidateSet('deploy', 'prepare', 'rollback', 'stop', 'start', 'status')][string]$Action,
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$prod = Join-Path $env:LOCALAPPDATA 'Kage Server'
$current = Join-Path $prod 'current'
$previous = Join-Path $prod 'previous'
$staging = Join-Path $prod 'staging'
$failed = Join-Path $prod 'failed'
$depsRoot = Join-Path $prod 'deps'
$stopFlag = Join-Path $prod 'stop.flag'
$taskName = 'Kage Server'
$legacyProd = Join-Path $env:LOCALAPPDATA 'MediaNinja'
$legacyTaskName = 'Media Ninja Server'

function Fail([string]$message) {
  Write-Host $message -ForegroundColor Red
  exit 1
}

# The server's data folder (server/src/config/data-dir.ts): %APPDATA%\Kage Server, or
# %APPDATA%\media-ninja until the server's first start after the rename moves it.
function DataDir {
  foreach ($name in 'KAGE_DATA', 'MEDIA_NINJA_DATA') {
    $value = [Environment]::GetEnvironmentVariable($name)
    if ($value) { return $value }
  }
  $dir = Join-Path $env:APPDATA 'Kage Server'
  $legacy = Join-Path $env:APPDATA 'media-ninja'
  if (-not (Test-Path $dir) -and (Test-Path $legacy)) { return $legacy }
  return $dir
}

function LogPath { return Join-Path (DataDir) 'logs\server.log' }

function Port {
  $file = Join-Path (DataDir) 'config.json'
  try { if (Test-Path $file) { $p = (Get-Content $file -Raw | ConvertFrom-Json).port; if ($p) { return [int]$p } } } catch { }
  return 18470
}

function Healthy([int]$port) {
  try { return (Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 3).StatusCode -eq 200 } catch { return $false }
}

# Who is listening on the port: 'prod' (this copy), 'legacy' (the copy from before the rename),
# 'dev' (anything else, e.g. nest --watch) or $null.
function PortOwner([int]$port) {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { return $null }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)"
  if ($proc -and $proc.CommandLine -like "*$prod\*") { return 'prod' }
  if ($proc -and $proc.CommandLine -like "*$legacyProd\*") { return 'legacy' }
  return 'dev'
}

function Version([string]$dir) {
  $file = Join-Path $dir 'VERSION.txt'
  if (Test-Path $file) { return (Get-Content $file -Raw).Trim() }
  return '(none)'
}

# A release folder holds a junction to its packages (deps\<hash>): remove the link itself first,
# or a recursive delete would empty the shared packages folder through it.
function RemoveRelease([string]$dir) {
  if (-not (Test-Path $dir)) { return }
  $link = Join-Path $dir 'server\node_modules'
  if (Test-Path $link) { cmd /c rmdir "$link" | Out-Null }
  Remove-Item -Recurse -Force $dir
}

# The tray app (scripts\tray\KageServer.cs) that runs node without a console window, compiled
# with the C# compiler that ships with .NET Framework (every Windows has it).
function BuildTray([string]$outDir) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path $csc)) { Fail "C# compiler not found: $csc" }
  $src = Join-Path $repo 'scripts\tray\KageServer.cs'
  $ico = Join-Path $repo 'desktop-electron\build\icon.ico'
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
  $out = Join-Path $outDir 'KageServer.exe'
  $output = & $csc /nologo /codepage:65001 /optimize /target:winexe "/out:$out" "/win32icon:$ico" "/resource:$ico,tray.ico" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll $src 2>&1
  if ($LASTEXITCODE -ne 0) { $output | ForEach-Object { Write-Host "  $_" }; Fail 'Tray app failed to compile: production was not touched.' }
}

function RegisterTask {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Fail 'node.exe is not on PATH' }
  $exe = Join-Path $current 'tray\KageServer.exe'
  $arg = "--node `"$node`""
  $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if ($existing -and $existing.Actions[0].Execute -eq $exe -and $existing.Actions[0].Arguments -eq $arg) { return }
  $action = New-ScheduledTaskAction -Execute $exe -Argument $arg -WorkingDirectory $current
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $trigger.Delay = 'PT20S'
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $settings.Hidden = $true
  $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Write-Host "Login task '$taskName' now starts $exe"
}

function ProdProcesses([string]$root) {
  Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='powershell.exe' OR Name='KageServer.exe' OR Name='MediaNinjaTray.exe'" |
    Where-Object { $_.CommandLine -like "*$root\*" -or $_.ExecutablePath -like "$root\*" }
}

# Stops the copy in $root started by $task: the tray app sees stop.flag, stops node and quits
# (removing its icon); start-backend.ps1 (old versions) just doesn't restart node. Whatever is
# still around after a few seconds gets killed.
function StopCopy([string]$root, [string]$task, [string]$trayName) {
  if (-not (Test-Path $root)) { return }
  New-Item -ItemType File -Force -Path (Join-Path $root 'stop.flag') | Out-Null
  for ($i = 0; $i -lt 16 -and (Get-Process $trayName -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$root\*" }); $i++) {
    Start-Sleep -Milliseconds 500
  }
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  ProdProcesses $root | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function StopProd {
  StopCopy $prod $taskName 'KageServer'
  StopCopy $legacyProd $legacyTaskName 'MediaNinjaTray'
  $port = Port
  for ($i = 0; $i -lt 20 -and ((PortOwner $port) -in @('prod', 'legacy')); $i++) { Start-Sleep -Milliseconds 500 }
}

# After the first deploy under the new name: the old login task would start the old copy, which
# looks for its data in %APPDATA%\media-ninja (moved by now), so it goes.
function RetireLegacy {
  if (Get-ScheduledTask -TaskName $legacyTaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $legacyTaskName -Confirm:$false
    Write-Host "Removed the old login task '$legacyTaskName'."
  }
  if (Test-Path $legacyProd) {
    Write-Host "The copy from before the rename, $legacyProd, isn't used any more: delete it when you like." -ForegroundColor Yellow
  }
}

function StartProd([int]$waitSeconds = 90) {
  $port = Port
  $owner = PortOwner $port
  if ($owner -eq 'dev') { Fail "The dev server is using port $port. Stop it first (Ctrl+C in its terminal), then start production again." }
  if ($owner -eq 'legacy') { Fail "The copy from before the rename ($legacyProd) is running on port $port. Run a deploy to replace it." }
  if ($owner -eq 'prod' -and (Healthy $port)) { Write-Host "Already running on port $port ($(Version $current))"; return $true }
  if (-not (Test-Path (Join-Path $current 'server\dist\main.js'))) { Fail "Nothing deployed yet: run the deploy first." }
  Remove-Item -Force $stopFlag -ErrorAction SilentlyContinue
  RegisterTask
  Start-ScheduledTask -TaskName $taskName
  Write-Host -NoNewline "Starting on port $port"
  for ($i = 0; $i -lt $waitSeconds; $i++) {
    Start-Sleep -Seconds 1
    if (Healthy $port) { Write-Host " - running ($(Version $current))"; return $true }
    Write-Host -NoNewline '.'
  }
  Write-Host ' - no answer'
  return $false
}

function LogTail {
  $log = LogPath
  if (Test-Path $log) { Write-Host "--- last lines of $log"; Get-Content $log -Tail 15 | ForEach-Object { Write-Host "  $_" } }
}

switch ($Action) {
  'status' {
    $port = Port
    $owner = PortOwner $port
    $state = if (-not $owner) { 'not running' } elseif ($owner -eq 'prod') { if (Healthy $port) { 'production is running' } else { 'production is starting or not answering' } } elseif ($owner -eq 'legacy') { "the copy from before the rename is running ($legacyProd): deploy to replace it" } else { 'the DEV server is running (production is stopped)' }
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Write-Host "Port $port`: $state"
    Write-Host "Current:  $(Version $current)"
    Write-Host "Previous: $(Version $previous)   (rollback goes back to this)"
    Write-Host "Login task: $(if ($task) { "$($task.State), runs $($task.Actions[0].Execute)" } else { 'not registered (start or deploy registers it)' })"
    $trayRunning = Get-Process KageServer -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$prod\*" }
    Write-Host "Tray app:   $(if ($trayRunning) { 'running' } else { 'not running' })"
    Write-Host "Folder: $prod"
    Write-Host "Data:   $(DataDir)"
    Write-Host "Log:    $(LogPath)"
  }

  'stop' {
    $port = Port
    StopProd
    $owner = PortOwner $port
    if ($owner -eq 'dev') { Write-Host "Production stopped; the dev server is the one on port $port." }
    else { Write-Host "Production stopped. Start the dev server now; run 'Backend Production - Start' or a deploy when you're done." }
  }

  'start' {
    if (-not (StartProd)) { LogTail; exit 1 }
  }

  'rollback' {
    if (-not (Test-Path $previous)) { Fail 'There is no previous version to go back to.' }
    StopProd
    RemoveRelease $failed
    Rename-Item $current (Split-Path $failed -Leaf)
    Rename-Item $previous (Split-Path $current -Leaf)
    Rename-Item $failed (Split-Path $previous -Leaf)
    Write-Host "Rolled back to $(Version $current)"
    if (-not (StartProd)) { LogTail; exit 1 }
  }

  { $_ -in 'deploy', 'prepare' } {
    $port = Port
    if ($Action -eq 'deploy' -and (PortOwner $port) -eq 'dev') { Fail "The dev server is using port $port. Stop it first (Ctrl+C in its terminal), then deploy." }

    if (-not $SkipBuild) {
      Write-Host '== Building server and web UI'
      Push-Location $repo
      npm run build
      $built = $LASTEXITCODE -eq 0
      Pop-Location
      if (-not $built) { Fail 'Build failed: production was not touched.' }
    }

    Write-Host '== Preparing the new version'
    RemoveRelease $staging
    New-Item -ItemType Directory -Force -Path (Join-Path $staging 'server'), (Join-Path $staging 'web'), (Join-Path $staging 'kage-tv') | Out-Null
    Copy-Item -Recurse (Join-Path $repo 'server\dist') (Join-Path $staging 'server\dist')
    Copy-Item -Recurse (Join-Path $repo 'server\assets') (Join-Path $staging 'server\assets')
    Copy-Item (Join-Path $repo 'server\package.json') (Join-Path $staging 'server\package.json')
    Copy-Item -Recurse (Join-Path $repo 'web\dist') (Join-Path $staging 'web\dist')
    Copy-Item -Recurse (Join-Path $repo 'kage-tv\dist') (Join-Path $staging 'kage-tv\dist')
    Copy-Item -Recurse (Join-Path $repo 'release-notes') (Join-Path $staging 'release-notes')
    BuildTray (Join-Path $staging 'tray')
    $commit = (git -C $repo rev-parse --short HEAD 2>$null)
    $dirty = if (git -C $repo status --porcelain 2>$null) { ' + uncommitted changes' } else { '' }
    Set-Content -Encoding utf8 (Join-Path $staging 'VERSION.txt') "deployed $(Get-Date -Format 'yyyy-MM-dd HH:mm'), commit $commit$dirty"

    # Production packages, installed once per set of dependencies (and Node version: native modules).
    $pkg = Get-Content (Join-Path $repo 'server\package.json') -Raw | ConvertFrom-Json
    $depsKey = ($pkg.dependencies | ConvertTo-Json -Compress) + (node -v)
    $sha = [System.Security.Cryptography.SHA1]::Create()
    $hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($depsKey)) | Select-Object -First 6 | ForEach-Object { $_.ToString('x2') })
    $deps = Join-Path $depsRoot $hash
    if (-not (Test-Path (Join-Path $deps 'node_modules'))) {
      Write-Host "== Installing production packages (dependencies changed): $deps"
      New-Item -ItemType Directory -Force -Path $deps | Out-Null
      Copy-Item (Join-Path $repo 'server\package.json') (Join-Path $deps 'package.json')
      Push-Location $deps
      npm install --omit=dev --no-fund --no-audit
      $installed = $LASTEXITCODE -eq 0
      Pop-Location
      if (-not $installed) { Remove-Item -Recurse -Force $deps; Fail 'npm install failed: production was not touched.' }
    } else {
      Write-Host "== Packages unchanged, reusing $deps"
    }
    cmd /c mklink /J "$(Join-Path $staging 'server\node_modules')" "$(Join-Path $deps 'node_modules')" | Out-Null

    if ($Action -eq 'prepare') {
      Write-Host "Prepared $(Version $staging) in $staging (not switched to)"
      return
    }

    Write-Host '== Switching to the new version'
    StopProd
    RemoveRelease $previous
    if (Test-Path $current) { Rename-Item $current (Split-Path $previous -Leaf) }
    Rename-Item $staging (Split-Path $current -Leaf)

    if (StartProd) {
      # Keep only the package sets the current and previous versions link to (by folder name).
      $keep = @()
      foreach ($release in @($current, $previous)) {
        $link = Join-Path $release 'server\node_modules'
        if (Test-Path $link) { foreach ($target in @((Get-Item $link).Target)) { if ($target) { $keep += (Split-Path (Split-Path $target -Parent) -Leaf).ToLower() } } }
      }
      if ($keep.Count) {
        Get-ChildItem $depsRoot -Directory -ErrorAction SilentlyContinue |
          Where-Object { $keep -notcontains $_.Name.ToLower() } |
          ForEach-Object { Remove-Item -Recurse -Force $_.FullName }
      }
      Write-Host "Deployed: $(Version $current)"
      RetireLegacy
    } else {
      LogTail
      if (Test-Path $previous) {
        Write-Host '== The new version did not start: going back to the previous one'
        StopProd
        RemoveRelease $failed
        Rename-Item $current (Split-Path $failed -Leaf)
        Rename-Item $previous (Split-Path $current -Leaf)
        if (StartProd) { Write-Host "Back on $(Version $current). The failed build is in $failed." }
      }
      exit 1
    }
  }
}

