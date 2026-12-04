import type { LiveTvRecordingKind } from '../entities/live-tv.entity';

/**
 * Recording decisions that don't need the database (livetv-recorder.ts). No imports of our own:
 * test/recording-rules.test.ts loads this file as it is.
 */

/** As guide-rules.ts textKey: letters and digits only (any script), no case or accents. */
const textKey = (text: string | null | undefined) => (text ?? '')
  .normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '');

/** How a series rule recognises its airings. */
export const titleKey = (title: string) => textKey(title);

/** What a program looks like it is, from the guide: where the organize task would try to put it. */
export const recordingKindGuess = (program: {
  start: number; stop: number; category: string | null; episode: string | null; subtitle: string | null;
}): LiveTvRecordingKind => {
  const category = program.category || '';
  if (/\b(news|sports?|music|pop|rock|country|hip.?hop|weather|talk)\b/i.test(category)) return 'other';
  if (/\b(movies?|films?)\b/i.test(category)) return 'movie';
  if (program.episode || program.subtitle || /\bseries\b/i.test(category)) return 'tv';
  return program.stop - program.start >= 75 * 60_000 ? 'movie' : 'other';
};

/** "S3E4", else the episode's name: the same episode aired again is recorded once. */
export const episodeKeyOf = (row: { episode: string | null; subtitle: string | null }) => {
  const code = /S\s*(\d+)\s*E\s*(\d+)/i.exec(row.episode || '');
  if (code) return `s${Number(code[1])}e${Number(code[2])}`;
  return textKey(row.subtitle) || null;
};

/**
 * Recordings that overlap more than `limit` others at some moment: id → how many overlap there and
 * when the latest of them starts (when the clash begins).
 */
export const conflictsOf = (rows: Array<{ id: string; start: number; stop: number }>, limit: number) => {
  const out = new Map<string, { count: number; at: number }>();
  for (const row of rows) {
    const overlapping = rows.filter((other) => other.start < row.stop && row.start < other.stop);
    // Count the most at once during this one: check at each overlapping start.
    let most = 0;
    let at = row.start;
    for (const point of overlapping.map((other) => Math.max(other.start, row.start))) {
      const n = overlapping.filter((other) => other.start <= point && other.stop > point).length;
      if (n > most) {
        most = n;
        at = point;
      }
    }
    if (most > limit) out.set(row.id, { count: most, at });
  }
  return out;
};
