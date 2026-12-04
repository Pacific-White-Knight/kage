import { appConfigResolved } from '../config/app-config';
import { platformKind } from './os';
import { scheduledTaskQuery } from './scheduled-task';

const TASK_NAME = 'Kage Server';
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

/** Starting at login, where it isn't a Windows task yet (the Mac app and Linux service come later). */
const NOT_APPLICABLE: Record<'mac' | 'linux', string> = {
  mac: "Starting at login comes with the Kage Server app for Mac, which isn't built yet.",
  linux: "Start it with systemd, or with Docker's restart policy.",
};

export const productionMode = (): boolean => process.env.NODE_ENV === 'production';

export const autostartStatus = async (): Promise<IAutostartStatus> => {
  const production = productionMode();
  const name = TASK_NAME;
  const kind = platformKind();
  if (kind !== 'windows') {
    return {
      applicable: false,
      name,
      installed: false,
      enabled: false,
      state: null,
      lastRunAt: null,
      lastResult: null,
      level: 'skip',
      detail: NOT_APPLICABLE[kind],
    };
  }
  const row = await scheduledTaskQuery(TASK_NAME);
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
      detail: `Last start failed (code ${lastResult}). See %APPDATA%\\Kage Server\\logs\\server.log`,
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
