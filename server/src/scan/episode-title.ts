/**
 * Episode titles from file names vs TMDB's: shows named with another numbering (old Plex / TVDB:
 * "S01E01-E02 Encounter at Farpoint", "S01E03 The Naked Now") would land one episode off by
 * number alone. The title decides when it clearly points at another episode of the season.
 */

const squash = (value: string) => value
  .toLowerCase()
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, '');

const bigrams = (value: string) => {
  const grams = new Map<string, number>();
  for (let i = 0; i < value.length - 1; i += 1) {
    const gram = value.slice(i, i + 2);
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  return grams;
};

/** 1 = same title; ~0.85+ = spelling variant ("Judgement" / "Judgment"); low = different episode. */
export const episodeTitleScore = (a: string | null | undefined, b: string | null | undefined): number => {
  const x = squash(a || '');
  const y = squash(b || '');
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x))) return 0.9;
  const gx = bigrams(x);
  const gy = bigrams(y);
  let shared = 0;
  for (const [gram, n] of gx) shared += Math.min(n, gy.get(gram) || 0);
  return (2 * shared) / Math.max(1, x.length - 1 + y.length - 1);
};

/** A title this close to the numbered episode keeps the number (spelling differences). */
const KEEP_SCORE = 0.6;
/** Another episode must match at least this well, and clearly better than the numbered one. */
const MOVE_SCORE = 0.75;
const MOVE_MARGIN = 0.2;

/**
 * Which episode of the season a file belongs to: its number, unless its title clearly names
 * another episode (exactly, while the numbered one isn't exact; or much better). Ties go to the
 * nearest number.
 */
export const episodeNumberByTitle = (
  episodes: Array<{ episodeNumber: number; title: string }>,
  number: number,
  title: string,
): number => {
  if (!title || !episodes.length) return number;
  const current = episodes.find((row) => row.episodeNumber === number);
  const currentScore = current ? episodeTitleScore(title, current.title) : 0;
  if (currentScore === 1) return number;
  let best: { episodeNumber: number; score: number } | null = null;
  for (const row of episodes) {
    if (row.episodeNumber === number) continue;
    const score = episodeTitleScore(title, row.title);
    if (!best || score > best.score
      || (score === best.score && Math.abs(row.episodeNumber - number) < Math.abs(best.episodeNumber - number))) {
      best = { episodeNumber: row.episodeNumber, score };
    }
  }
  if (!best) return number;
  if (best.score === 1) return best.episodeNumber;
  if (currentScore >= KEEP_SCORE) return number;
  if (best.score >= MOVE_SCORE && best.score - currentScore >= MOVE_MARGIN) return best.episodeNumber;
  return number;
};
