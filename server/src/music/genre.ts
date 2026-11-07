/**
 * Normalizes a genre tag to one display genre: first entry of "Rock; Pop" / "Rock/Pop" /
 * "Rock, Pop", trimmed, ID3v1 "(17)" codes dropped. Returns '' when there's nothing usable so the
 * backfill can tell "read, empty" from "not read yet" (null).
 */
export const genreClean = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  const first = raw.split(/[;/,|]/)[0].replace(/^\(\d+\)/, '').trim();
  if (!first || /^\d+$/.test(first) || /^(other|unknown|genre)$/i.test(first)) return '';
  return first.length > 40 ? first.slice(0, 40) : first;
};
