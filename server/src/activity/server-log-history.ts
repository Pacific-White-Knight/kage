import fs from 'fs';
import path from 'path';
import { dataDirGet } from '../config/data-dir';
import type { ActivityLevel, IActivityEntry } from './activity-log.service';

/** How much of the end of server.log is read at startup. */
const TAIL_BYTES = 256 * 1024;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
/** `[Nest] 26672  - 11/11/2026, 3:20:12 AM     LOG [RouterExplorer] Mapped ... +2ms` */
const NEST = /^\[Nest\] \d+\s+-\s+(.+?)\s+(LOG|ERROR|WARN|DEBUG|VERBOSE|FATAL) \[([^\]]+)\] ?(.*?)(?: \+\d+ms)?$/;
/** Tray app (and the older start-backend.ps1): `2026-11-11 04:19:36 -07:00 [tray] message`. */
const TRAY = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(?: ([+-]\d\d:\d\d))? (?:\[tray\] )?(.*)$/;

const LEVELS: Record<string, ActivityLevel> = {
  LOG: 'info',
  ERROR: 'error',
  FATAL: 'error',
  WARN: 'warn',
  DEBUG: 'debug',
  VERBOSE: 'debug',
};

type HistoryEntry = Omit<IActivityEntry, 'id'>;

/**
 * Earlier runs of the production server, from the end of server.log (its console output, written
 * by the tray app), as activity entries: so the Activity log shows what happened before the last
 * restart, including why it crashed. Read before this run logs anything (logs are buffered until
 * the logger is set), so nothing is listed twice.
 */
export const serverLogHistory = (maxEntries: number): HistoryEntry[] => {
  const file = path.join(dataDirGet(), 'logs', 'server.log');
  let text: string;
  let start: number;
  try {
    const size = fs.statSync(file).size;
    start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, buffer, 0, buffer.length, start);
    } finally {
      fs.closeSync(fd);
    }
    // Parts written by the old PowerShell launcher (`*>>`) are UTF-16: read as UTF-8 their ASCII
    // has a NUL after every character (and the BOM becomes U+FFFD), so drop those.
    text = buffer.toString('utf8').replace(/[\0\uFFFD\uFEFF]/g, '');
  } catch {
    return [];
  }

  const lines = text.split(/\r?\n/);
  if (start > 0) lines.shift(); // cut off mid-line
  const entries: HistoryEntry[] = [];
  let last: HistoryEntry | null = null;
  for (const raw of lines) {
    const line = raw.replace(ANSI, '').trimEnd();
    if (!line) continue;

    const nest = NEST.exec(line);
    if (nest) {
      last = { at: isoOf(new Date(nest[1])), level: LEVELS[nest[2]] ?? 'info', source: nest[3], message: nest[4] };
      entries.push(last);
      continue;
    }

    const tray = TRAY.exec(line);
    if (tray) {
      const [, day, time, offset, message] = tray;
      const at = isoOf(new Date(offset ? `${day}T${time}${offset}` : `${day}T${time}`));
      const level: ActivityLevel = /exited with code (?!0\b)|crashed|could not|missing|not restarting/i.test(message) ? 'warn' : 'info';
      last = { at, level, source: 'Tray', message };
      entries.push(last);
      continue;
    }

    // Anything else is raw console output: a stack trace or the rest of a multi-line message
    // belongs to the entry above it; otherwise it stands alone.
    if (last && (/^\s/.test(line) || last.level === 'error') && last.message.length < 4000) {
      last.message += `\n${line}`;
      continue;
    }
    last = { at: last?.at ?? new Date(0).toISOString(), level: /error|exception/i.test(line) ? 'error' : 'info', source: 'Console', message: line };
    entries.push(last);
  }
  return entries.slice(-maxEntries);
};

const isoOf = (date: Date) => (Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString());
