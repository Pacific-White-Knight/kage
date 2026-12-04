import { ChildProcess, spawn } from 'child_process';
import { platformKind } from './os';

/**
 * Keeps the machine from sleeping while the server is busy (updates/keep-awake.service decides
 * when). Mac: `caffeinate -i`, which stops idle sleep but lets the display sleep, tied to this
 * process with -w so it ends with the server. Closing a laptop's lid still sleeps it. Windows and
 * Linux: nothing yet (a PC that runs the server is usually set never to sleep).
 */

let holder: ChildProcess | null = null;

export const keepAwakeSupported = (): boolean => platformKind() === 'mac';

/** Holds or releases the wake lock. Calling it again with the same value does nothing. */
export const keepAwakeSet = (on: boolean) => {
  if (!keepAwakeSupported()) return;
  if (on && !holder) {
    const child = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    const clear = () => { if (holder === child) holder = null; };
    child.on('exit', clear);
    child.on('error', clear);
    holder = child;
  } else if (!on && holder) {
    holder.kill();
    holder = null;
  }
};

export const keepAwakeHeld = (): boolean => holder !== null;
