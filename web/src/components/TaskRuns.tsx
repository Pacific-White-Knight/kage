import { IScheduledTask, ITaskLibrary, ITaskRun } from '../types';

/** Ticks per task: its latest runs, newest on the right. */
const RUN_TICKS = 10;

const TONE = {
  ok: '#3A9D6A',
  warn: '#C0913F',
  fail: '#C9484D',
  empty: '#2E2E36',
} as const;

const n = (value: number) => value.toLocaleString();
/** What a task counts: files for most, titles for Refresh metadata. */
const UNITS: Record<string, string> = { metadata: 'title' };
const countOf = (count: number, unit = 'file') => `${n(count)} ${unit}${count === 1 ? '' : 's'}`;

const clock = (date: Date) => {
  const hour = date.getHours();
  return `${hour % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
};

export const hourLabel = (hour: number) => `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`;

/** "2:28 AM" today, "Sunday 3:10 AM" this past week, "Nov 6 9:18 PM" before that. */
const whenLabel = (iso: string) => {
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return clock(date);
  const days = (now.getTime() - date.getTime()) / 86_400_000;
  if (days < 6) return `${date.toLocaleDateString(undefined, { weekday: 'long' })} ${clock(date)}`;
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${clock(date)}`;
};

const durationLabel = (ms: number | null | undefined) => {
  if (ms == null || ms < 0) return null;
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
};

const runDuration = (run: ITaskRun) => (run.endedAt ? durationLabel(new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) : null);

const runDone = (run: ITaskRun) => run.processed + run.failed;

const failedText = (run: ITaskRun) => (run.failed ? ` · ${n(run.failed)} failed` : '');

/** Red: the run itself broke. Amber: it ran, some files failed. Green: everything it got to worked. */
const runTone = (run: ITaskRun) => {
  if (run.status === 'failed' || run.status === 'interrupted') return TONE.fail;
  return run.failed ? TONE.warn : TONE.ok;
};

const runTitle = (run: ITaskRun, unit?: string) => {
  const files = (count: number) => countOf(count, unit);
  const head = `${whenLabel(run.startedAt)}${run.trigger === 'manual' ? ' (Run now)' : ''}`;
  const dur = runDuration(run);
  const parts = [head];
  if (run.status === 'finished') parts.push('Finished');
  if (run.status === 'stopped') parts.push('Stopped when the window ended');
  if (run.status === 'cancelled') parts.push('Stopped from Settings');
  if (run.status === 'interrupted') parts.push('Interrupted: the server stopped');
  if (run.status === 'failed') parts.push(`Failed: ${run.message || 'error'}`);
  if (run.total) parts.push(run.status === 'finished' ? files(runDone(run)) : `${n(runDone(run))} of ${files(run.total)}`);
  else if (run.status === 'finished' && run.message) parts.push(run.message);
  if (run.failed) parts.push(`${n(run.failed)} failed`);
  if (dur) parts.push(dur);
  return parts.join(' · ');
};

/**
 * The line under a task's name. `step` is what the running job is doing right now (e.g. a
 * season's audio being read): files only count once fully decided, often a season at a time.
 */
export const taskStatusLine = (
  task: IScheduledTask,
  on: boolean,
  windowEnd: number,
  live: { done: number; total: number } | null,
  step = '',
) => {
  if (!on) return 'Disabled';
  const files = (count: number) => countOf(count, UNITS[task.id]);
  const current = task.current;
  const now = step ? ` · ${step}` : '';
  if (current) {
    if (!current.total) return `Starting…${now}`;
    return `This run ${n(runDone(current))} / ${files(current.total)}${failedText(current)}${now}`;
  }
  if (live) return live.total ? `This run ${n(live.done)} / ${files(live.total)}${now}` : `Starting…${now}`;
  const last = task.runs?.[task.runs.length - 1];
  if (!last) {
    if (!task.lastRunAt) return 'Never run';
    const dur = durationLabel(task.lastDurationMs);
    return `Last ran ${whenLabel(task.lastRunAt)}${dur ? ` · ${dur}` : ''}`;
  }
  const of = last.total ? ` · ${n(runDone(last))} of ${files(last.total)}` : '';
  if (last.status === 'stopped') return `Stopped at ${hourLabel(windowEnd)} when the window ended${of} · rest continues next run`;
  if (last.status === 'cancelled') return `Stopped ${whenLabel(last.endedAt || last.startedAt)}${of}${failedText(last)} · rest continues next run`;
  if (last.status === 'interrupted') return `Interrupted ${whenLabel(last.startedAt)}, the server stopped${of} · rest continues next run`;
  if (last.status === 'failed') return `Failed ${whenLabel(last.startedAt)} · ${last.message || 'error'}`;
  const dur = runDuration(last);
  // No file counts (e.g. the database backup): its own summary, like "240 MB · 7 backups kept".
  const done = last.total ? ` · ${files(runDone(last))}` : task.library ? ' · nothing new' : last.message ? ` · ${last.message}` : '';
  return `Last ran ${whenLabel(last.startedAt)}${dur ? ` · ${dur}` : ''}${done}${failedText(last)}`;
};

/** Shown while the task runs, or while the library has files left or failed. */
export const libraryBarShown = (library: ITaskLibrary | null | undefined, running: boolean): library is ITaskLibrary => Boolean(
  library && (running || library.pending > 0 || library.failed > 0),
);

/** The whole library: processed (green), failed (red), not yet processed (grey). */
export const LibraryBar = ({ library }: { library: ITaskLibrary }) => {
  const total = library.processed + library.failed + library.pending;
  const share = (value: number) => (total ? `${(value / total) * 100}%` : '0%');
  return (
    <div
      className="mt-2.5 flex h-[5px] w-full max-w-[720px] overflow-hidden rounded-full"
      style={{ background: TONE.empty }}
      title={`Library: ${n(library.processed)} processed · ${n(library.failed)} failed · ${n(library.pending)} not yet processed`}
    >
      <div className="h-full transition-[width] duration-500" style={{ width: share(library.processed), background: TONE.ok }} />
      <div className="h-full transition-[width] duration-500" style={{ width: share(library.failed), minWidth: library.failed ? 4 : 0, background: TONE.fail }} />
    </div>
  );
};

/** The task's latest runs, oldest left; empty slots before its first runs. */
export const RunTicks = ({ runs, dim, taskId }: { runs: ITaskRun[] | undefined; dim: boolean; taskId?: string }) => {
  const shown = (runs || []).slice(-RUN_TICKS);
  const empty = RUN_TICKS - shown.length;
  return (
    <div className="flex items-center gap-[3px]" style={{ opacity: dim ? 0.35 : 1 }} aria-label="Latest runs">
      {Array.from({ length: empty }, (_, index) => (
        <span key={`empty-${index}`} className="h-6 w-[6px] rounded-[2px]" style={{ background: TONE.empty }} title="No run" />
      ))}
      {shown.map((run) => (
        <span key={run.id} className="h-6 w-[6px] rounded-[2px]" style={{ background: runTone(run) }} title={runTitle(run, UNITS[taskId || ''])} />
      ))}
    </div>
  );
};
