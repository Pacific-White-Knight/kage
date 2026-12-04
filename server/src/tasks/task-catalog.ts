export type TaskId = 'stills' | 'intros' | 'credits' | 'recaps' | 'metadata' | 'backup' | 'recordings' | 'cleanup';
export type TaskCadence = 'nightly' | 'weekly' | 'monthly';
export type TaskRunner = 'detect-segments' | 'detect-recaps' | 'episode-stills' | 'db-backup' | 'metadata-refresh' | 'recordings-organize';

export interface ITaskDefinition {
  id: TaskId;
  name: string;
  desc: string;
  defaultCadence: TaskCadence;
  defaultEnabled: boolean;
  implemented: boolean;
  runner?: TaskRunner;
}

export const TASK_CATALOG: ITaskDefinition[] = [
  { id: 'stills', name: 'Generate episode images', desc: 'Grabs a frame from the video for episodes TMDB has no image for', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'episode-stills' },
  { id: 'intros', name: 'Detect intros', desc: 'Enables Skip intro on TV episodes', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'detect-segments' },
  { id: 'credits', name: 'Detect credits', desc: 'Starts Up next when credits roll', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'detect-segments' },
  // Reads every episode's whole video, so it waits until intros and credits have nothing left to do.
  { id: 'recaps', name: 'Detect recaps and previews', desc: 'Enables Skip recap / Skip preview. Reads whole episodes, so it runs after intros and credits', defaultCadence: 'nightly', defaultEnabled: false, implemented: true, runner: 'detect-recaps' },
  { id: 'metadata', name: 'Refresh metadata', desc: 'Airing shows weekly (new episode names and images), the rest every 6 months', defaultCadence: 'weekly', defaultEnabled: true, implemented: true, runner: 'metadata-refresh' },
  { id: 'backup', name: 'Back up database', desc: 'Keeps the last 7 backups in the data folder', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'db-backup' },
  // Off until the user turns it on: it moves files into their libraries (livetv/livetv-organize.ts).
  { id: 'recordings', name: 'Organize recordings', desc: 'Moves Live TV recordings identified as a movie or a show’s episode into your movie and TV libraries. The rest stay in Recordings', defaultCadence: 'nightly', defaultEnabled: false, implemented: true, runner: 'recordings-organize' },
  // Not built yet, on purpose (measured 2026-11-14). Playback already deletes transcodes, and
  // detection already prunes audio clips / fingerprints of files gone from the library; only
  // ~10 MB was orphaned. The real target is audio-cache/segments (~33 GB: a 10 min head + 5 min
  // tail clip per episode), kept so a matcher or fingerprint change can re-analyse without
  // re-reading every video from the drives. Build this once intro / credits detection is
  // settled: drop the clips of long-analysed episodes, keep the fingerprints.
  { id: 'cleanup', name: 'Clean up cache', desc: 'Off for now: turned on once intro and credits detection is settled, to trim its audio clip cache', defaultCadence: 'weekly', defaultEnabled: false, implemented: false },
];

export const taskDefinition = (id: string) => TASK_CATALOG.find((task) => task.id === id);

export const SEGMENT_TASK_IDS = ['intros', 'credits'] as const;
export const RECAPS_TASK_ID = 'recaps';
