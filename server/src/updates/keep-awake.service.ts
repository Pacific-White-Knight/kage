import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { keepAwakeHeld, keepAwakeSet, keepAwakeSupported } from '../platform/keep-awake';
import { LibraryJobService } from '../scan/library-job.service';
import { UpdatesService } from './updates.service';

/** How often it looks at whether the server is busy. */
const CHECK_MS = 60 * 1000;

/**
 * Keeps a Mac awake while the server is busy (platform/keep-awake): the same things an update
 * waits for (recording or about to, someone watching or listening, a scan, an extraction, files
 * moving into the library), and nightly tasks too, which a sleeping Mac would cut off.
 */
@Injectable()
export class KeepAwakeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KeepAwakeService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly updates: UpdatesService,
    private readonly jobs: LibraryJobService,
  ) {}

  onModuleInit() {
    if (!keepAwakeSupported()) return;
    this.timer = setInterval(() => { void this.check(); }, CHECK_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    keepAwakeSet(false);
  }

  private async check() {
    try {
      const reasons = await this.updates.busyReasons();
      if (this.jobs.isRunning() && !reasons.length) reasons.push('A task is running');
      const was = keepAwakeHeld();
      keepAwakeSet(reasons.length > 0);
      if (!was && reasons.length) this.logger.log(`Keeping the Mac awake: ${reasons.join(' · ')}`);
      if (was && !reasons.length) this.logger.log('Nothing running: the Mac can sleep again');
    } catch (err) {
      this.logger.warn(`Keep awake: ${err instanceof Error ? err.message : err}`);
    }
  }
}
