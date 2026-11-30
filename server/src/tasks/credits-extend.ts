/**
 * Credits found by audio start where the closing music matches the other episodes. An episode
 * with longer credits (a big guest cast) often has its own, longer edit of the theme, so only the
 * shared last seconds match: TNG 3x04's credits roll from 44:24 but its music matches the season
 * only from 45:13. Credits on a dark background (a starfield, black) then show the real start.
 */

/** Audio credits under this fraction of the season's usual length are checked against the picture. */
export const CREDITS_SHORT_FRACTION = 0.6;
/** Moved earlier, credits may run at most this many times the season's usual length. */
export const CREDITS_DARK_MAX_FACTOR = 1.75;
/** Fewer episodes with audio credits than this: no usual length to go by. */
export const CREDITS_MEDIAN_MIN_EPISODES = 3;

const median = (values: number[]) => {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** The season's usual audio-credits length (seconds), or null when too few episodes have one. */
export const creditsUsualSeconds = (lengths: number[]): number | null => {
  const found = lengths.filter((value) => value > 0);
  return found.length >= CREDITS_MEDIAN_MIN_EPISODES ? median(found) : null;
};

/** Audio credits short enough, next to the season's, to be worth a look at the picture. */
export const creditsLookShort = (credits: { start: number; end: number }, usual: number | null) => (
  usual !== null && credits.end - credits.start < usual * CREDITS_SHORT_FRACTION
);

/**
 * The start to use for audio credits given the dark run at the end of the file (or null). The
 * run only moves the start earlier when it's the same credits: the audio credits begin inside
 * it, and the whole roll stays within CREDITS_DARK_MAX_FACTOR of the usual length (so a dark
 * last scene running into the credits can't swallow the end of the episode).
 */
export const creditsStartWithDark = (
  credits: { start: number; end: number },
  dark: { start: number; end: number } | null,
  duration: number,
  usual: number,
  mergeGapSeconds: number,
): number | null => {
  if (!dark || dark.start >= credits.start) return null;
  if (credits.start > dark.end + mergeGapSeconds) return null;
  if (duration - dark.start > usual * CREDITS_DARK_MAX_FACTOR) return null;
  return dark.start;
};
