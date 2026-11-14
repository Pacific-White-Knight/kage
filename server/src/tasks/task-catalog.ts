export type TaskId = 'thumbs' | 'stills' | 'chapters' | 'intros' | 'credits' | 'recaps' | 'loudness' | 'metadata' | 'backup' | 'cleanup';
export type TaskCadence = 'nightly' | 'weekly' | 'monthly';
export type TaskRunner = 'detect-segments' | 'detect-recaps' | 'episode-stills';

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
  { id: 'thumbs', name: 'Generate seek thumbnails', desc: 'Preview frames shown when scrubbing', defaultCadence: 'nightly', defaultEnabled: true, implemented: false },
  { id: 'stills', name: 'Generate episode images', desc: 'Grabs a frame from the video for episodes TMDB has no image for', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'episode-stills' },
  { id: 'chapters', name: 'Create chapter images', desc: 'Thumbnails for each chapter marker', defaultCadence: 'nightly', defaultEnabled: true, implemented: false },
  { id: 'intros', name: 'Detect intros', desc: 'Enables Skip intro on TV episodes', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'detect-segments' },
  { id: 'credits', name: 'Detect credits', desc: 'Starts Up next when credits roll', defaultCadence: 'nightly', defaultEnabled: true, implemented: true, runner: 'detect-segments' },
  // Reads every episode's whole video, so it waits until intros and credits have nothing left to do.
  { id: 'recaps', name: 'Detect recaps and previews', desc: 'Enables Skip recap / Skip preview. Reads whole episodes, so it runs after intros and credits', defaultCadence: 'nightly', defaultEnabled: false, implemented: true, runner: 'detect-recaps' },
  { id: 'loudness', name: 'Analyze audio loudness', desc: 'Evens out volume between titles', defaultCadence: 'weekly', defaultEnabled: false, implemented: false },
  { id: 'metadata', name: 'Refresh metadata', desc: 'Updates ratings, artwork and new episodes', defaultCadence: 'weekly', defaultEnabled: true, implemented: false },
  { id: 'backup', name: 'Back up database', desc: 'Keeps the last 7 backups in the data folder', defaultCadence: 'nightly', defaultEnabled: true, implemented: false },
  { id: 'cleanup', name: 'Clean up cache', desc: 'Removes artwork and transcodes no longer used', defaultCadence: 'weekly', defaultEnabled: true, implemented: false },
];

export const taskDefinition = (id: string) => TASK_CATALOG.find((task) => task.id === id);

export const SEGMENT_TASK_IDS = ['intros', 'credits'] as const;
export const RECAPS_TASK_ID = 'recaps';
