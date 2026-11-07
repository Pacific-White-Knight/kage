import { Injectable, Logger } from '@nestjs/common';
import { Subject } from 'rxjs';
import { ActivityLogService } from '../activity/activity-log.service';

export class JobCancelledError extends Error {
  constructor(message = 'Scan stopped') {
    super(message);
    this.name = 'JobCancelledError';
  }
}

export const isJobCancelled = (err: unknown) => err instanceof JobCancelledError;

export interface IScanProgress {
  running: boolean;
  stage: string;
  current: number;
  total: number;
  percent: number;
  message: string;
  rootId?: string | null;
  cancelled?: boolean;
}

@Injectable()
export class LibraryJobService {
  private readonly logger = new Logger(LibraryJobService.name);
  readonly progress$ = new Subject<IScanProgress>();
  private running = false;
  private cancelled = false;
  private abort: AbortController | null = null;

  constructor(private readonly activity: ActivityLogService) {}
  private lastProgress: IScanProgress = {
    running: false, stage: 'idle', current: 0, total: 0, percent: 0, message: '', rootId: null, cancelled: false,
  };

  isRunning(): boolean {
    return this.running;
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  throwIfCancelled() {
    if (this.cancelled) throw new JobCancelledError();
  }

  cancel(): boolean {
    if (!this.running || this.cancelled) return false;
    this.cancelled = true;
    this.abort?.abort();
    return true;
  }

  progressGet(): IScanProgress {
    return this.lastProgress;
  }

  emit(stage: string, current: number, total: number, message: string, rootId?: string | null) {
    if (this.cancelled) return;
    const percent = total > 0 ? Math.round((current / total) * 100) : 0;
    this.lastProgress = {
      running: true,
      stage,
      current,
      total,
      percent,
      message,
      rootId: rootId === undefined ? this.lastProgress.rootId : rootId,
      cancelled: false,
    };
    this.progress$.next(this.lastProgress);
    if (message) {
      const prefix = total > 0 ? `${percent}% · ` : '';
      this.activity.push(stage === 'error' ? 'error' : 'info', jobSource(stage), `${prefix}${message}`);
    }
  }

  async run(work: () => Promise<void>): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    this.cancelled = false;
    this.abort = new AbortController();
    try {
      await work();
      if (this.cancelled) this.markStopped();
    } catch (err) {
      if (this.cancelled || isJobCancelled(err)) {
        this.markStopped();
      } else {
        this.logger.error(err);
        this.emit('error', 0, 0, err instanceof Error ? err.message : String(err));
      }
    } finally {
      this.running = false;
      this.abort = null;
      if (this.lastProgress.running) {
        this.lastProgress = { ...this.lastProgress, running: false };
        this.progress$.next(this.lastProgress);
      }
    }
    return true;
  }

  private markStopped() {
    const { current, total } = this.lastProgress;
    const message = total > 0
      ? `Scan stopped · ${current} of ${total} files checked`
      : 'Scan stopped';
    this.lastProgress = {
      ...this.lastProgress,
      running: false,
      stage: 'stopped',
      message,
      cancelled: true,
    };
    this.progress$.next(this.lastProgress);
    this.activity.push('info', 'Scan', message);
  }
}

const jobSource = (stage: string) => {
  if (stage === 'scanning' || stage === 'probing') return 'Scan';
  if (stage === 'matching') return 'Match';
  if (stage === 'task' || stage === 'done') return 'Task';
  if (stage === 'error') return 'Job';
  return 'Job';
};
