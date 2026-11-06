import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlaybackState, ScheduledTask, SchedulerSettings, TranscodeSession } from '../entities';
import { SegmentKind } from '../entities/media-segment.entity';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { LibraryJobService } from '../scan/library-job.service';
import { SegmentDetectService } from './segment-detect.service';
import { SEGMENT_TASK_IDS, TASK_CATALOG, TaskCadence, taskDefinition } from './task-catalog';

const WATCH_IDLE_SQL = "datetime('now', '-10 minutes')";

@Injectable()
export class TaskSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    @InjectRepository(ScheduledTask) private readonly tasks: Repository<ScheduledTask>,
    @InjectRepository(SchedulerSettings) private readonly settings: Repository<SchedulerSettings>,
    @InjectRepository(PlaybackState) private readonly playback: Repository<PlaybackState>,
    @InjectRepository(TranscodeSession) private readonly transcodes: Repository<TranscodeSession>,
    private readonly jobs: LibraryJobService,
    private readonly detect: SegmentDetectService,
    private readonly ffmpeg: FfmpegService,
  ) {}

  async onModuleInit() {
    await this.seed();
    await this.capabilitiesStore();
    this.timer = setInterval(() => { void this.tick(); }, 60_000);
    setTimeout(() => { void this.tick(); }, 5_000);
    setTimeout(() => { void this.capabilitiesStore(); }, 15_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async snapshot() {
    await this.seed();
    const settings = await this.settingsGet();
    try {
      const caps = await this.ffmpeg.capabilities();
      if (settings.chromaprint !== caps.chromaprint || settings.blackframe !== caps.blackframe) {
        settings.chromaprint = caps.chromaprint;
        settings.blackframe = caps.blackframe;
        await this.settings.save(settings);
      }
    } catch {
      /* keep last stored flags */
    }
    const rows = await this.tasks.find();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      windowStart: settings.windowStart,
      windowEnd: settings.windowEnd,
      pauseOnStream: settings.pauseOnStream,
      chromaprint: settings.chromaprint,
      blackframe: settings.blackframe,
      running: this.jobs.isRunning(),
      progress: this.jobs.progressGet(),
      tasks: TASK_CATALOG.map((def) => {
        const row = byId.get(def.id);
        return {
          id: def.id,
          name: def.name,
          desc: def.desc,
          enabled: row?.enabled ?? def.defaultEnabled,
          cadence: row?.cadence ?? def.defaultCadence,
          implemented: def.implemented,
          lastRunAt: row?.lastRunAt ?? null,
          lastDurationMs: row?.lastDurationMs ?? null,
          lastMessage: row?.lastMessage ?? null,
        };
      }),
    };
  }

  async save(body: {
    windowStart?: number;
    windowEnd?: number;
    pauseOnStream?: boolean;
    tasks?: Array<{ id: string; enabled: boolean; cadence: string }>;
  }) {
    const settings = await this.settingsGet();
    if (typeof body.windowStart === 'number') settings.windowStart = clampHour(body.windowStart);
    if (typeof body.windowEnd === 'number') settings.windowEnd = clampHour(body.windowEnd);
    if (typeof body.pauseOnStream === 'boolean') settings.pauseOnStream = body.pauseOnStream;
    await this.settings.save(settings);
    if (body.tasks) {
      for (const patch of body.tasks) {
        const def = taskDefinition(patch.id);
        if (!def) continue;
        let row = await this.tasks.findOne({ where: { id: patch.id } });
        if (!row) row = this.tasks.create({ id: patch.id });
        row.enabled = Boolean(patch.enabled);
        row.cadence = cadenceOf(patch.cadence);
        await this.tasks.save(row);
      }
    }
    return this.snapshot();
  }

  async runNow(id: string): Promise<'started' | 'busy' | 'stub' | 'missing'> {
    const def = taskDefinition(id);
    if (!def) return 'missing';
    if (!def.implemented || def.runner !== 'detect-segments') return 'stub';
    if (this.jobs.isRunning()) return 'busy';
    const kinds = await this.enabledSegmentKinds();
    if (!kinds.length) {
      const clicked = id === 'credits' ? 'credits' : 'intro';
      void this.startDetect([clicked], false);
      return 'started';
    }
    void this.startDetect(kinds, false);
    return 'started';
  }

  inWindow(now = new Date(), startHour?: number, endHour?: number) {
    const start = startHour ?? 2;
    const end = endHour ?? 5;
    const hour = now.getHours();
    if (start === end) return true;
    if (start < end) return hour >= start && hour < end;
    return hour >= start || hour < end;
  }

  private async tick() {
    if (this.jobs.isRunning()) return;
    const settings = await this.settingsGet();
    if (!this.inWindow(new Date(), settings.windowStart, settings.windowEnd)) return;
    if (settings.pauseOnStream && await this.someoneWatching()) return;
    const due = await this.dueSegmentKinds();
    if (!due.length) return;
    const kinds = await this.enabledSegmentKinds();
    await this.startDetect(kinds.length ? kinds : due, true);
  }

  private async startDetect(kinds: SegmentKind[], honorWindow: boolean) {
    const started = Date.now();
    this.logger.log(`Starting segment detection (${kinds.join(', ')}${honorWindow ? ', scheduled' : ', run now'})`);
    const ok = await this.jobs.run(async () => {
      this.jobs.emit('task', 0, 0, honorWindow ? 'Scheduled intros and credits' : 'Detecting intros and credits');
      const message = await this.detect.run({
        kinds,
        shouldPause: honorWindow
          ? async () => {
            const row = await this.settingsGet();
            return !this.inWindow(new Date(), row.windowStart, row.windowEnd);
          }
          : undefined,
      });
      this.jobs.emit('done', 0, 0, message);
      await this.stamp(kinds, Date.now() - started, message);
      this.logger.log(`Segment detection finished in ${((Date.now() - started) / 1000).toFixed(1)}s: ${message}`);
    });
    if (!ok) this.logger.warn('Segment detection skipped; another library job is running');
  }

  private async stamp(kinds: SegmentKind[], durationMs: number, message: string) {
    const paused = message.toLowerCase().includes('paused');
    if (paused) return;
    const ids = kinds.includes('intro') && kinds.includes('credits')
      ? [...SEGMENT_TASK_IDS]
      : kinds.map((kind) => (kind === 'intro' ? 'intros' : 'credits'));
    const now = new Date();
    for (const id of ids) {
      const row = await this.tasks.findOne({ where: { id } });
      if (!row) continue;
      row.lastRunAt = now;
      row.lastDurationMs = durationMs;
      row.lastMessage = message;
      await this.tasks.save(row);
    }
  }

  private async dueSegmentKinds(): Promise<SegmentKind[]> {
    const kinds: SegmentKind[] = [];
    for (const id of SEGMENT_TASK_IDS) {
      const row = await this.tasks.findOne({ where: { id } });
      const def = taskDefinition(id);
      if (!row || !def?.implemented || !row.enabled) continue;
      if (!this.isDue(row.lastRunAt, row.cadence as TaskCadence)) continue;
      kinds.push(id === 'intros' ? 'intro' : 'credits');
    }
    return kinds;
  }

  private async enabledSegmentKinds(): Promise<SegmentKind[]> {
    const kinds: SegmentKind[] = [];
    for (const id of SEGMENT_TASK_IDS) {
      const row = await this.tasks.findOne({ where: { id } });
      if (row?.enabled) kinds.push(id === 'intros' ? 'intro' : 'credits');
    }
    return kinds;
  }

  private isDue(lastRunAt: Date | null, cadence: TaskCadence) {
    if (!lastRunAt) return true;
    const elapsed = Date.now() - new Date(lastRunAt).getTime();
    if (cadence === 'nightly') return elapsed >= 20 * 3600 * 1000;
    if (cadence === 'weekly') return elapsed >= 6 * 24 * 3600 * 1000;
    return elapsed >= 25 * 24 * 3600 * 1000;
  }

  private async someoneWatching() {
    const playback = await this.playback
      .createQueryBuilder('p')
      .where(`datetime(p.updatedAt) >= ${WATCH_IDLE_SQL}`)
      .getCount();
    if (playback > 0) return true;
    const transcode = await this.transcodes
      .createQueryBuilder('t')
      .where(`datetime(t.lastAccessAt) >= ${WATCH_IDLE_SQL}`)
      .getCount();
    return transcode > 0;
  }

  private async seed() {
    for (const def of TASK_CATALOG) {
      const existing = await this.tasks.findOne({ where: { id: def.id } });
      if (existing) continue;
      await this.tasks.save(this.tasks.create({
        id: def.id,
        enabled: def.defaultEnabled,
        cadence: def.defaultCadence,
      }));
    }
    await this.settingsGet();
  }

  private async capabilitiesStore() {
    try {
      const caps = await this.ffmpeg.capabilities();
      const settings = await this.settingsGet();
      settings.chromaprint = caps.chromaprint;
      settings.blackframe = caps.blackframe;
      await this.settings.save(settings);
    } catch (err) {
      this.logger.warn(`Could not record ffmpeg capabilities: ${err instanceof Error ? err.message : err}`);
    }
  }

  private async settingsGet() {
    let row = await this.settings.findOne({ where: { id: 'default' } });
    if (!row) {
      row = this.settings.create({ id: 'default', windowStart: 2, windowEnd: 5, pauseOnStream: true });
      await this.settings.save(row);
    }
    return row;
  }
}

const clampHour = (value: number) => Math.min(23, Math.max(0, Math.round(value)));

const cadenceOf = (value: string): TaskCadence => {
  if (value === 'weekly' || value === 'monthly') return value;
  return 'nightly';
};
