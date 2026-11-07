import { execFile } from 'child_process';
import { promisify } from 'util';
import { appConfigResolved } from '../config/app-config';

const execFileAsync = promisify(execFile);
const TASK_NAME = 'Media Ninja Server';
const NEVER_RAN = 267011;
const STILL_RUNNING = 267009;

export type HealthLevel = 'ok' | 'warn' | 'fail' | 'skip';

export interface IAutostartStatus {
  applicable: boolean;
  name: string;
  installed: boolean;
  enabled: boolean;
  state: string | null;
  lastRunAt: string | null;
  lastResult: number | null;
  level: HealthLevel;
  detail: string;
}

interface ITaskRow {
  missing?: boolean;
  name?: string;
  state?: string;
  enabled?: boolean;
  lastRun?: string | null;
  lastResult?: number | null;
}

const SCRIPT = [
  "$ErrorActionPreference = 'Continue'",
  `$task = Get-ScheduledTask -TaskName '${TASK_NAME}' -ErrorAction SilentlyContinue`,
  "if (-not $task) { Write-Output '{\"missing\":true}'; exit 0 }",
  `$info = Get-ScheduledTaskInfo -TaskName '${TASK_NAME}'`,
  '$last = $info.LastRunTime',
  '$next = $info.NextRunTime',
  "$lastIso = if ($last -and $last.Year -ge 1980) { $last.ToUniversalTime().ToString('o') } else { $null }",
  "$nextIso = if ($next -and $next.Year -ge 1980) { $next.ToUniversalTime().ToString('o') } else { $null }",
  '@{ name = [string]$task.TaskName; state = [string]$task.State; enabled = [bool]$task.Settings.Enabled; lastRun = $lastIso; lastResult = [int]$info.LastTaskResult; nextRun = $nextIso } | ConvertTo-Json -Compress',
].join('\n');

export const productionMode = (): boolean => process.env.NODE_ENV === 'production';

export const autostartStatus = async (): Promise<IAutostartStatus> => {
  const production = productionMode();
  const name = TASK_NAME;
  if (process.platform !== 'win32') {
    return {
      applicable: false,
      name,
      installed: false,
      enabled: false,
      state: null,
      lastRunAt: null,
      lastResult: null,
      level: 'skip',
      detail: 'Logon autostart is a Windows scheduled task.',
    };
  }
  const row = await taskQuery();
  if (!row || row.missing) {
    return {
      applicable: true,
      name,
      installed: false,
      enabled: false,
      state: null,
      lastRunAt: null,
      lastResult: null,
      level: production ? 'fail' : 'skip',
      detail: production
        ? `Not installed. Run scripts\\install-backend-autostart.ps1 so the server starts 45s after you log in.`
        : 'Not needed while the Nest watch task is running. Install the logon task for when you close the IDE.',
    };
  }
  const state = row.state || null;
  const enabled = Boolean(row.enabled) && state !== 'Disabled';
  const lastResult = Number.isFinite(row.lastResult) ? Number(row.lastResult) : null;
  const lastRunAt = row.lastRun || null;
  if (!enabled) {
    return {
      applicable: true,
      name,
      installed: true,
      enabled: false,
      state,
      lastRunAt,
      lastResult,
      level: production ? 'fail' : 'warn',
      detail: `Scheduled task "${name}" exists but is disabled.`,
    };
  }
  if (production && lastResult != null && lastResult !== 0 && lastResult !== NEVER_RAN && lastResult !== STILL_RUNNING) {
    return {
      applicable: true,
      name,
      installed: true,
      enabled: true,
      state,
      lastRunAt,
      lastResult,
      level: 'warn',
      detail: `Last start failed (code ${lastResult}). See %APPDATA%\\media-ninja\\logs\\server.log`,
    };
  }
  return {
    applicable: true,
    name,
    installed: true,
    enabled: true,
    state,
    lastRunAt,
    lastResult,
    level: 'ok',
    detail: production
      ? `Scheduled task "${name}" is ${state || 'Ready'}. Starts 45s after logon.`
      : `Installed. Idle while this development server holds port ${appConfigResolved().port}.`,
  };
};

const taskQuery = async (): Promise<ITaskRow | null> => {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      { windowsHide: true, timeout: 12_000 },
    );
    const text = stdout.trim().replace(/^\uFEFF/, '');
    if (!text) return null;
    return JSON.parse(text) as ITaskRow;
  } catch {
    return null;
  }
};
