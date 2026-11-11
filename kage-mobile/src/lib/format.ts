import type { IPlayback } from '@media-ninja/shared';

/** 1:05:09 / 4:07 */
export const clockText = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/** 2h 14m / 48m */
export const runtimeText = (minutes: number | null | undefined) => {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};

/** 0..1 through a title, or 0 when it hasn't been started or is finished. */
export const progressRatio = (playback: IPlayback | null | undefined) => {
  if (!playback || playback.watched || !playback.durationSeconds) return 0;
  return Math.min(1, Math.max(0, playback.positionSeconds / playback.durationSeconds));
};

/** Where Play starts: the saved spot, unless it's finished or barely started. */
export const resumeSeconds = (playback: IPlayback | null | undefined) =>
  playback && !playback.watched && playback.positionSeconds >= 30 ? playback.positionSeconds : 0;
