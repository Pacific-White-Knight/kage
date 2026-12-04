import { execFile } from 'child_process';
import { promisify } from 'util';
import { platformKind } from './os';

/**
 * Windows Task Scheduler: the logon task that starts the production server. No imports from the
 * app beyond platform/, so config/data-dir can use it without a cycle.
 */

const execFileAsync = promisify(execFile);

export interface IScheduledTask {
  missing?: boolean;
  name?: string;
  state?: string;
  enabled?: boolean;
  lastRun?: string | null;
  lastResult?: number | null;
}

const queryScript = (name: string) => [
  "$ErrorActionPreference = 'Continue'",
  `$task = Get-ScheduledTask -TaskName '${name}' -ErrorAction SilentlyContinue`,
  "if (-not $task) { Write-Output '{\"missing\":true}'; exit 0 }",
  `$info = Get-ScheduledTaskInfo -TaskName '${name}'`,
  '$last = $info.LastRunTime',
  '$next = $info.NextRunTime',
  "$lastIso = if ($last -and $last.Year -ge 1980) { $last.ToUniversalTime().ToString('o') } else { $null }",
  "$nextIso = if ($next -and $next.Year -ge 1980) { $next.ToUniversalTime().ToString('o') } else { $null }",
  '@{ name = [string]$task.TaskName; state = [string]$task.State; enabled = [bool]$task.Settings.Enabled; lastRun = $lastIso; lastResult = [int]$info.LastTaskResult; nextRun = $nextIso } | ConvertTo-Json -Compress',
].join('\n');

/** The task's state, or null when it couldn't be read (not Windows, PowerShell failed). */
export const scheduledTaskQuery = async (name: string): Promise<IScheduledTask | null> => {
  if (platformKind() !== 'windows') return null;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', queryScript(name)],
      { windowsHide: true, timeout: 12_000 },
    );
    const text = stdout.trim().replace(/^﻿/, '');
    if (!text) return null;
    return JSON.parse(text) as IScheduledTask;
  } catch {
    return null;
  }
};

/** Turns a task off (fire and forget); nothing on other systems. */
export const scheduledTaskDisable = (name: string) => {
  if (platformKind() !== 'windows') return;
  execFile('schtasks.exe', ['/Change', '/TN', name, '/DISABLE'], { windowsHide: true }, () => undefined);
};
