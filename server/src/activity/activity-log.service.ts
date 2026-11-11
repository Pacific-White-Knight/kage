import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import { serverLogHistory } from './server-log-history';

export type ActivityLevel = 'debug' | 'info' | 'warn' | 'error';

export interface IActivityEntry {
  id: number;
  at: string;
  level: ActivityLevel;
  source: string;
  message: string;
}

const MAX_ENTRIES = 4000;
const MAX_MESSAGE = 4000;
const ANSI = /\x1B\[[0-9;]*m/g;

@Injectable()
export class ActivityLogService {
  private seq = 0;
  private readonly entries: IActivityEntry[] = [];
  readonly live$ = new Subject<IActivityEntry>();

  constructor() {
    // Production: start with the end of server.log, so earlier runs (and crashes) are listed.
    // The dev server writes to its terminal, so that file is production's and isn't shown there.
    if (process.env.NODE_ENV !== 'production') return;
    for (const entry of serverLogHistory(MAX_ENTRIES / 2)) {
      this.entries.push({ id: ++this.seq, ...entry });
    }
  }

  push(level: ActivityLevel, source: string, message: unknown) {
    const text = messageText(message);
    if (!text) return;
    const entry: IActivityEntry = {
      id: ++this.seq,
      at: new Date().toISOString(),
      level,
      source: (source || 'App').trim() || 'App',
      message: text.slice(0, MAX_MESSAGE),
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }
    this.live$.next(entry);
  }

  list(opts: { level?: string; q?: string; after?: number; limit?: number } = {}) {
    const after = Number(opts.after) || 0;
    const limit = Math.min(MAX_ENTRIES, Math.max(1, Number(opts.limit) || 2000));
    const level = (opts.level || '').toLowerCase();
    const q = (opts.q || '').trim().toLowerCase();
    const rows = this.entries.filter((entry) => {
      if (after && entry.id <= after) return false;
      if (level && level !== 'all' && entry.level !== level) return false;
      if (q && !`${entry.source} ${entry.message}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return {
      entries: rows.slice(-limit),
      total: this.entries.length,
    };
  }

  clear() {
    this.entries.length = 0;
  }
}

export const messageText = (message: unknown): string => {
  if (message == null) return '';
  if (typeof message === 'string') return message.replace(ANSI, '').trim();
  if (message instanceof Error) return (message.stack || message.message || '').replace(ANSI, '').trim();
  try {
    return JSON.stringify(message);
  } catch {
    return String(message);
  }
};
