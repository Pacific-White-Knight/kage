import { ILiveTvProgram } from '../../types';

export const SLOT_MS = 30 * 60_000;
export const PX_PER_MIN = 5;
/** The channel column, which the program titles stick to while the guide scrolls sideways. */
export const CHANNEL_W = 324;
export const GUIDE_HEADER_H = 40;
export const GRID_ROW_H = 64;

export type Span = { start: number; stop: number };

export const timeLabel = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const rangeLabel = (span: Span) => `${timeLabel(span.start)} – ${timeLabel(span.stop)}`;
export const slotStart = (ms: number) => Math.floor(ms / SLOT_MS) * SLOT_MS;
export const minutesLeft = (span: Span, now: number) => `${Math.max(1, Math.ceil((span.stop - now) / 60_000))} min left`;
export const spanProgress = (span: Span, now: number) => Math.min(1, Math.max(0, (now - span.start) / (span.stop - span.start)));

const durationLabel = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.max(1, minutes)} min`);

/** "Starts in 40 min" / "Ended 1 h 5 min ago" / "On now". */
export const relativeLabel = (span: Span, now: number) => {
  if (span.start <= now && span.stop > now) return 'On now';
  if (span.stop <= now) return `Ended ${durationLabel(Math.round((now - span.stop) / 60_000))} ago`;
  return `Starts in ${durationLabel(Math.round((span.start - now) / 60_000))}`;
};

export const programAt = (list: ILiveTvProgram[] | undefined, at: number) => list?.find((program) => program.start <= at && program.stop > at) ?? null;
export const programsFrom = (list: ILiveTvProgram[] | undefined, at: number, count: number) => (list ?? []).filter((program) => program.start >= at).slice(0, count);

/** "S3 E12 · Frozen Stiff", or null when the guide names no episode. */
export const episodeLabel = (program: ILiveTvProgram) => {
  if (!program.subtitle) return null;
  return [program.episode, program.subtitle].filter(Boolean).join(' · ');
};

/** The badge by the times: the guide's first category, "Movies" read as "Movie". */
export const kindLabel = (category: string | null) => {
  if (!category) return null;
  if (/^(movies?|films?|feature film)$/i.test(category)) return 'Movie';
  return category;
};
