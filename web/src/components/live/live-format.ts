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

/** What a program is called in the guide: the server's tidied headline (guide-rules.ts). */
export const programTitle = (program: ILiveTvProgram) => program.headline || program.title;

/** "S3E12 · Frozen Stiff", or null when there's nothing the title doesn't already say. */
export const episodeLabel = (program: ILiveTvProgram) => {
  if (program.headline) return program.secondary;
  if (!program.subtitle) return null;
  return [program.episode, program.subtitle].filter(Boolean).join(' · ');
};

/** An episode code: "S3E12", "S03E29", "S1 E2", "E5", "S4". */
const EPISODE_CODE = /^(S\d+(\s?E\d+)?|E\d+)$/i;

/**
 * A guide cell's second line: the episode's name without its code ("S4E4 · In 4/4" → "In 4/4"),
 * and none when the code is all there is. The hero and the program's details keep the code.
 */
export const guideLine = (program: ILiveTvProgram) => {
  const parts = (episodeLabel(program) ?? '').split(' · ').map((part) => part.trim()).filter((part) => part && !EPISODE_CODE.test(part));
  return parts.length ? parts.join(' · ') : null;
};

/** Narrower guide cells than this show no text. */
export const TEXT_MIN_W = 56;
/** The badge by the times: the guide's first category, "Movies" read as "Movie". */
export const kindLabel = (category: string | null) => {
  if (!category) return null;
  if (/^(movies?|films?|feature film)$/i.test(category)) return 'Movie';
  return category;
};
