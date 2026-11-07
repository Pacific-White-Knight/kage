$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$startScript = Join-Path $root 'scripts\start-backend.ps1'
$taskName = 'Media Ninja Server'

$found = Get-Command node -ErrorAction SilentlyContinue
if (-not $found) {
  throw 'node.exe is not on PATH. Open a terminal where `node -v` works, then run this installer again.'
}
$node = $found.Source

$arg = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$startScript`" -NodeExe `"$node`""
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$trigger.Delay = 'PT45S'
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew
$settings.Hidden = $true
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "Registered scheduled task '$taskName'"
Write-Host "Starts 45 seconds after you log in, as $env:USERNAME (so mapped drives like Z: are available)."
Write-Host "Uses $node"
Write-Host "Logs: $env:APPDATA\media-ninja\logs\server.log"

$main = Join-Path $root 'server\dist\main.js'
if (-not (Test-Path -LiteralPath $main)) {
  $pkg = Join-Path $root 'package.json'
  if (-not (Test-Path -LiteralPath $pkg)) {
    throw "missing $main — unpack a full release zip, then run this installer from that folder"
  }
  Write-Host 'Building server + web once so the task has something to run...'
  Set-Location $root
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
}

Start-ScheduledTask -TaskName $taskName
Write-Host "Started '$taskName'. If port 18470 is already taken (VS Code Nest), this start is a no-op."
