import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlaybackState, ScheduledTask, SchedulerSettings, TaskRun, TranscodeSession } from '../entities';
import { SegmentKind } from '../entities/media-segment.entity';
import { TaskRunStatus, TaskRunTrigger } from '../entities/task-run.entity';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { isJobCancelled, LibraryJobService } from '../scan/library-job.service';
import { EpisodeStillsService } from './episode-stills.service';
import { IDetectCounts, IDetectRunResult, SegmentDetectService } from './segment-detect.service';
import { SEGMENT_TASK_IDS, TASK_CATALOG, TaskCadence, taskDefinition } from './task-catalog';

const WATCH_IDLE_SQL = "datetime('now', '-10 minutes')";
/** Runs kept per task (Settings shows the last 10 as ticks). */
const RUN_HISTORY_KEEP = 60;
/** Ticks shown per task. */
const RUN_HISTORY_SHOWN = 10;
/** Counts of a run in progress are written this often (so a crash still leaves them). */
const RUN_SAVE_MS = 5_000;

const kindTask = (kind: SegmentKind) => (kind === 'intro' ? 'intros' : 'credits');
const taskKind = (id: string): SegmentKind | null => (id === 'intros' ? 'intro' : id === 'credits' ? 'credits' : null);

const runView = (run: TaskRun) => ({
  id: run.id,
  status: run.status,
  trigger: run.trigger,
  startedAt: new Date(run.startedAt).toISOString(),
  endedAt: run.endedAt ? new Date(run.endedAt).toISOString() : null,
  total: run.total,
  processed: run.processed,
  failed: run.failed,
  message: run.message,
});

@Injectable()
export class TaskSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Runs in progress, by task id (their counts update live). */
  private readonly live = new Map<string, TaskRun>();
  /** Writes of live counts, one after another. */
  private saving: Promise<unknown> = Promise.resolve();
  /** Tonight's batches stopped because someone started watching; carry on once they stop. */
  private resumeAfterWatching = false;

  constructor(
    @InjectRepository(ScheduledTask) private readonly tasks: Repository<ScheduledTask>,
    @InjectRepository(SchedulerSettings) private readonly settings: Repository<SchedulerSettings>,
    @InjectRepository(TaskRun) private readonly runs: Repository<TaskRun>,
    @InjectRepository(PlaybackState) private readonly playback: Repository<PlaybackState>,
    @InjectRepository(TranscodeSession) private readonly transcodes: Repository<TranscodeSession>,
    private readonly jobs: LibraryJobService,
    private readonly detect: SegmentDetectService,
    private readonly ffmpeg: FfmpegService,
    private readonly stills: EpisodeStillsService,
  ) {}

  async onModuleInit() {
    await this.seed();
    // Runs still "running" belong to a server that stopped (crash, restart, deploy) mid-run.
    await this.runs.update({ status: 'running' }, { status: 'interrupted', message: 'The server stopped during the run' });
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
    let library: Awaited<ReturnType<SegmentDetectService['libraryCounts']>> | null = null;
    try {
      library = await this.detect.libraryCounts();
    } catch (err) {
      this.logger.warn(`Could not count analyzed episodes: ${err instanceof Error ? err.message : err}`);
    }
    const tasks: Array<Record<string, unknown>> = [];
    for (const def of TASK_CATALOG) {
      const row = byId.get(def.id);
      const recent = await this.runs.find({ where: { taskId: def.id }, order: { startedAt: 'DESC', id: 'DESC' }, take: RUN_HISTORY_SHOWN });
      const latest = recent.find((run) => run.status !== 'running');
      const live = this.live.get(def.id);
      const kind = taskKind(def.id);
      tasks.push({
        id: def.id,
        name: def.name,
        desc: def.desc,
        enabled: row?.enabled ?? def.defaultEnabled,
        cadence: row?.cadence ?? def.defaultCadence,
        implemented: def.implemented,
        lastRunAt: latest ? new Date(latest.startedAt).toISOString() : row?.lastRunAt ?? null,
        lastDurationMs: latest?.endedAt
          ? new Date(latest.endedAt).getTime() - new Date(latest.startedAt).getTime()
          : row?.lastDurationMs ?? null,
        lastMessage: latest?.message ?? row?.lastMessage ?? null,
        runs: recent.filter((run) => run.id !== live?.id).reverse().map(runView),
        current: live ? runView(live) : null,
        library: kind && def.implemented && library ? library[kind] : null,
      });
    }
    return {
      windowStart: settings.windowStart,
      windowEnd: settings.windowEnd,
      pauseOnStream: settings.pauseOnStream,
      chromaprint: settings.chromaprint,
      blackframe: settings.blackframe,
      running: this.jobs.isRunning(),
      progress: this.jobs.progressGet(),
      tasks,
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
    if (!def.implemented || !def.runner) return 'stub';
    if (this.jobs.isRunning()) return 'busy';
    if (def.runner === 'episode-stills') {
      void this.startStills('manual');
      return 'started';
    }
    const kinds = await this.enabledSegmentKinds();
    if (!kinds.length) {
      const clicked = id === 'credits' ? 'credits' : 'intro';
      void this.startDetect([clicked], 'manual');
      return 'started';
    }
    void this.startDetect(kinds, 'manual');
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
    if (!this.inWindow(new Date(), settings.windowStart, settings.windowEnd)) {
      this.resumeAfterWatching = false;
      return;
    }
    if (settings.pauseOnStream && await this.someoneWatching()) return;
    // Episode images first: a quick pass, while intro / credits detection can fill the night.
    if (await this.stillsDue()) {
      await this.startStills('scheduled');
      return;
    }
    const due = await this.dueSegmentKinds();
    if (!due.length && !this.resumeAfterWatching) return;
    this.resumeAfterWatching = false;
    const kinds = await this.enabledSegmentKinds();
    if (!kinds.length && !due.length) return;
    await this.startDetect(kinds.length ? kinds : due, 'scheduled');
  }

  /**
   * One run is one batch (up to DETECT_BATCH_FILES). Scheduled runs start the next batch while the
   * window is open and nobody is watching, so a big backlog still moves a whole night's worth.
   */
  private async startDetect(kinds: SegmentKind[], trigger: TaskRunTrigger) {
    const scheduled = trigger === 'scheduled';
    this.logger.log(`Starting segment detection (${kinds.join(', ')}${scheduled ? ', scheduled' : ', run now'})`);
    const ok = await this.jobs.run(async () => {
      this.jobs.emit('task', 0, 0, scheduled ? 'Scheduled intros and credits' : 'Detecting intros and credits');
      for (;;) {
        const result = await this.detectBatch(kinds, trigger);
        if (!scheduled || result.stopped || !result.more) {
          this.jobs.emit('done', 0, 0, result.message);
          return;
        }
        const settings = await this.settingsGet();
        if (!this.inWindow(new Date(), settings.windowStart, settings.windowEnd)) {
          this.jobs.emit('done', 0, 0, 'The rest continues in the next maintenance window');
          return;
        }
        if (settings.pauseOnStream && await this.someoneWatching()) {
          this.resumeAfterWatching = true;
          this.jobs.emit('done', 0, 0, 'Waiting until nobody is watching');
          return;
        }
      }
    });
    if (!ok) this.logger.warn('Segment detection skipped; another library job is running');
  }

  /** One recorded run per task (intros and credits share the pass but count their own files). */
  private async detectBatch(kinds: SegmentKind[], trigger: TaskRunTrigger): Promise<IDetectRunResult> {
    const started = new Date();
    const runs = new Map<SegmentKind, TaskRun>();
    for (const kind of kinds) {
      const run = await this.runs.save(this.runs.create({
        taskId: kindTask(kind),
        trigger,
        status: 'running',
        startedAt: started,
        endedAt: null,
        total: 0,
        processed: 0,
        failed: 0,
        message: null,
      }));
      runs.set(kind, run);
      this.live.set(run.taskId, run);
    }
    let lastSave = 0;
    const countsCopy = (counts: Map<SegmentKind, IDetectCounts>) => {
      for (const [kind, run] of runs) {
        const count = counts.get(kind);
        if (!count) continue;
        run.total = count.total;
        run.processed = count.processed;
        run.failed = count.failed;
      }
    };
    const onProgress = (counts: Map<SegmentKind, IDetectCounts>) => {
      countsCopy(counts);
      if (Date.now() - lastSave < RUN_SAVE_MS) return;
      lastSave = Date.now();
      for (const run of runs.values()) {
        const patch = { total: run.total, processed: run.processed, failed: run.failed };
        this.saving = this.saving.then(() => this.runs.update(run.id, patch)).catch(() => undefined);
      }
    };
    const finish = async (status: TaskRunStatus, message: string, counts?: Map<SegmentKind, IDetectCounts>) => {
      if (counts) countsCopy(counts);
      const ended = new Date();
      for (const run of runs.values()) {
        run.status = status;
        run.endedAt = ended;
        run.message = message;
      }
      await this.saving;
      await this.runs.save([...runs.values()]);
      for (const run of runs.values()) this.live.delete(run.taskId);
      await this.stamp([...runs.values()], ended.getTime() - started.getTime(), message);
      await this.prune([...runs.values()].map((run) => run.taskId));
      const summary = [...runs.values()].map((run) => `${run.taskId} ${run.processed + run.failed}/${run.total}${run.failed ? ` (${run.failed} failed)` : ''}`).join(', ');
      this.logger.log(`Segment detection ${status} in ${((ended.getTime() - started.getTime()) / 1000).toFixed(1)}s: ${summary}`);
    };
    try {
      const result = await this.detect.run({
        kinds,
        onProgress,
        shouldPause: trigger === 'scheduled'
          ? async () => {
            const row = await this.settingsGet();
            return !this.inWindow(new Date(), row.windowStart, row.windowEnd);
          }
          : undefined,
      });
      await finish(result.stopped ? 'stopped' : 'finished', result.message, result.counts);
      return result;
    } catch (err) {
      const cancelled = this.jobs.isCancelled() || isJobCancelled(err);
      await finish(
        cancelled ? 'cancelled' : 'failed',
        cancelled ? 'Stopped from Settings' : (err instanceof Error ? err.message : String(err)),
      ).catch((saveErr) => this.logger.warn(`Could not record the run: ${saveErr instanceof Error ? saveErr.message : saveErr}`));
      throw err;
    }
  }

  private async startStills(trigger: TaskRunTrigger) {
    const scheduled = trigger === 'scheduled';
    this.logger.log(`Starting episode images (${scheduled ? 'scheduled' : 'run now'})`);
    const ok = await this.jobs.run(async () => {
      this.jobs.emit('task', 0, 0, 'Making episode images');
      const message = await this.stillsRun(trigger);
      this.jobs.emit('done', 0, 0, message);
    });
    if (!ok) this.logger.warn('Episode images skipped; another library job is running');
  }

  /** One recorded run of the episode images task; scheduled runs stop when the window closes or someone watches. */
  private async stillsRun(trigger: TaskRunTrigger): Promise<string> {
    const started = new Date();
    const run = await this.runs.save(this.runs.create({
      taskId: 'stills',
      trigger,
      status: 'running',
      startedAt: started,
      endedAt: null,
      total: 0,
      processed: 0,
      failed: 0,
      message: null,
    }));
    this.live.set(run.taskId, run);
    let lastSave = 0;
    const finish = async (status: TaskRunStatus, message: string) => {
      const ended = new Date();
      run.status = status;
      run.endedAt = ended;
      run.message = message;
      await this.saving;
      await this.runs.save(run);
      this.live.delete(run.taskId);
      await this.stamp([run], ended.getTime() - started.getTime(), message);
      await this.prune([run.taskId]);
    };
    try {
      const result = await this.stills.run({
        onProgress: (counts) => {
          run.total = counts.total;
          run.processed = counts.processed;
          run.failed = counts.failed;
          if (Date.now() - lastSave < RUN_SAVE_MS) return;
          lastSave = Date.now();
          const patch = { total: run.total, processed: run.processed, failed: run.failed };
          this.saving = this.saving.then(() => this.runs.update(run.id, patch)).catch(() => undefined);
        },
        shouldPause: trigger === 'scheduled'
          ? async () => {
            const row = await this.settingsGet();
            if (!this.inWindow(new Date(), row.windowStart, row.windowEnd)) return true;
            return row.pauseOnStream && await this.someoneWatching();
          }
          : undefined,
      });
      await finish(result.stopped ? 'stopped' : 'finished', result.message);
      return result.message;
    } catch (err) {
      const cancelled = this.jobs.isCancelled() || isJobCancelled(err);
      const message = cancelled ? 'Stopped from Settings' : (err instanceof Error ? err.message : String(err));
      await finish(cancelled ? 'cancelled' : 'failed', message)
        .catch((saveErr) => this.logger.warn(`Could not record the run: ${saveErr instanceof Error ? saveErr.message : saveErr}`));
      throw err;
    }
  }

  private async stillsDue(): Promise<boolean> {
    const row = await this.tasks.findOne({ where: { id: 'stills' } });
    if (!row?.enabled) return false;
    const last = await this.runs.findOne({ where: { taskId: 'stills', trigger: 'scheduled' }, order: { startedAt: 'DESC', id: 'DESC' } });
    return this.isDue(last ? last.startedAt : null, row.cadence as TaskCadence);
  }

  /** Last run on the task row too (older builds and the Server page read it). */
  private async stamp(runs: TaskRun[], durationMs: number, message: string) {
    for (const run of runs) {
      const row = await this.tasks.findOne({ where: { id: run.taskId } });
      if (!row) continue;
      row.lastRunAt = run.startedAt;
      row.lastDurationMs = durationMs;
      row.lastMessage = message;
      await this.tasks.save(row);
    }
  }

  private async prune(taskIds: string[]) {
    for (const taskId of taskIds) {
      await this.runs.query(
        `DELETE FROM task_runs WHERE taskId = ? AND id NOT IN (
          SELECT id FROM task_runs WHERE taskId = ? ORDER BY startedAt DESC, id DESC LIMIT ${RUN_HISTORY_KEEP})`,
        [taskId, taskId],
      );
    }
  }

  private async dueSegmentKinds(): Promise<SegmentKind[]> {
    const kinds: SegmentKind[] = [];
    for (const id of SEGMENT_TASK_IDS) {
      const row = await this.tasks.findOne({ where: { id } });
      const def = taskDefinition(id);
      if (!row || !def?.implemented || !row.enabled) continue;
      // Measured from scheduled runs: a "Run now" in the evening doesn't skip the night.
      const last = await this.runs.findOne({ where: { taskId: id, trigger: 'scheduled' }, order: { startedAt: 'DESC', id: 'DESC' } });
      if (!this.isDue(last ? last.startedAt : row.lastRunAt, row.cadence as TaskCadence)) continue;
      kinds.push(taskKind(id) as SegmentKind);
    }
    return kinds;
  }

  private async enabledSegmentKinds(): Promise<SegmentKind[]> {
    const kinds: SegmentKind[] = [];
    for (const id of SEGMENT_TASK_IDS) {
      const row = await this.tasks.findOne({ where: { id } });
      if (row?.enabled) kinds.push(taskKind(id) as SegmentKind);
    }
    return kinds;
  }

  /**
   * Nightly: 12 h since the last scheduled run started, so the next night's window always
   * qualifies (a night's batches all start inside one window) but the same window doesn't twice.
   */
  private isDue(lastRunAt: Date | null, cadence: TaskCadence) {
    if (!lastRunAt) return true;
    const elapsed = Date.now() - new Date(lastRunAt).getTime();
    if (cadence === 'nightly') return elapsed >= 12 * 3600 * 1000;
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
