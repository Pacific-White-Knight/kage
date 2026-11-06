import { Injectable, Logger } from '@nestjs/common';
import { Subject } from 'rxjs';
import { ActivityLogService } from '../activity/activity-log.service';

export interface IScanProgress {
  running: boolean;
  stage: string;
  current: number;
  total: number;
  percent: number;
  message: string;
  rootId?: string | null;
}

@Injectable()
export class LibraryJobService {
  private readonly logger = new Logger(LibraryJobService.name);
  readonly progress$ = new Subject<IScanProgress>();
  private running = false;

  constructor(private readonly activity: ActivityLogService) {}
  private lastProgress: IScanProgress = {
    running: false, stage: 'idle', current: 0, total: 0, percent: 0, message: '', rootId: null,
  };

  isRunning(): boolean {
    return this.running;
  }

  progressGet(): IScanProgress {
    return this.lastProgress;
  }

  emit(stage: string, current: number, total: number, message: string, rootId?: string | null) {
    const percent = total > 0 ? Math.round((current / total) * 100) : 0;
    this.lastProgress = {
      running: true,
      stage,
      current,
      total,
      percent,
      message,
      rootId: rootId === undefined ? this.lastProgress.rootId : rootId,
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
    try {
      await work();
    } catch (err) {
      this.logger.error(err);
      this.emit('error', 0, 0, err instanceof Error ? err.message : String(err));
    } finally {
      this.running = false;
      this.lastProgress = { ...this.lastProgress, running: false };
      this.progress$.next(this.lastProgress);
    }
    return true;
  }
}

const jobSource = (stage: string) => {
  if (stage === 'scanning' || stage === 'probing') return 'Scan';
  if (stage === 'matching') return 'Match';
  if (stage === 'task' || stage === 'done') return 'Task';
  if (stage === 'error') return 'Job';
  return 'Job';
};
