import type { ILiveTvChannel, ILiveTvProgram } from '@media-ninja/shared';

/** "8:47 PM" */
export const clockText = (ms: number) => {
  const date = new Date(ms);
  const hours = date.getHours();
  return `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
};

/** "34 min left" */
export const minutesLeftText = (stop: number, now: number) => `${Math.max(1, Math.ceil((stop - now) / 60_000))} min left`;

const spanText = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.max(1, minutes)} min`);

/** "Starts in 1 h 5 min" / "Ended 12 min ago" */
export const relativeText = (program: ILiveTvProgram, now: number) => (program.stop <= now
  ? `Ended ${spanText(Math.round((now - program.stop) / 60_000))} ago`
  : `Starts in ${spanText(Math.round((program.start - now) / 60_000))}`);

/** What a program is called in the guide: the server's tidied headline (server guide-rules.ts). */
export const programTitle = (program: ILiveTvProgram) => program.headline || program.title;

/** "S3E12 · Frozen Stiff", or null when there's nothing the title doesn't already say. */
export const episodeLabel = (program: ILiveTvProgram) => {
  if (program.headline) return program.secondary;
  if (!program.subtitle) return null;
  return [program.episode, program.subtitle].filter(Boolean).join(' · ');
};

/** How far through the program `now` is, 0..1. */
export const progressOf = (program: { start: number; stop: number }, now: number) => (
  program.stop > program.start ? Math.min(1, Math.max(0, (now - program.start) / (program.stop - program.start))) : 0
);

/** "Pluto TV · Canada" → "Pluto TV" */
export const sourceShort = (name: string) => name.split(' · ')[0];

/** "Pluto TV Westerns" → "PW" (a logo tile with no logo). */
export const channelInitials = (name: string) => name
  .split(/\s+/)
  .filter((word) => /^[A-Za-z0-9]/.test(word))
  .slice(0, 3)
  .map((word) => word[0].toUpperCase())
  .join('');

/**
 * What a row shows from a channel's programs: the one on now and the ones after it. Before its
 * programs load, the channel list's own "now" stands in for the first.
 */
export const programsFrom = (channel: ILiveTvChannel, programs: ILiveTvProgram[] | undefined, now: number): ILiveTvProgram[] => {
  if (programs) return programs.filter((program) => program.stop > now);
  if (channel.now && channel.now.stop > now) {
    return [{ ...channel.now, subtitle: null, desc: null, category: null, image: null, episode: null, secondary: null }];
  }
  return [];
};
