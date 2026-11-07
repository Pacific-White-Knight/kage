$ErrorActionPreference = 'Stop'
$taskName = 'Media Ninja Server'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if (-not $task) {
  Write-Host "No scheduled task named '$taskName'."
  exit 0
}
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
Write-Host "Removed scheduled task '$taskName'."
Write-Host 'Stop the running server separately if you still have it on port 18470.'
