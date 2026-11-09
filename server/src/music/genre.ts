/**
 * Normalizes a genre tag to one display genre: first entry of "Rock; Pop" / "Rock/Pop" /
 * "Rock, Pop", trimmed, ID3v1 "(17)" codes dropped. Returns '' when there's nothing usable so the
 * backfill can tell "read, empty" from "not read yet" (null).
 */
const GAME_SOUNDTRACK_FOLDER = 'music - game soundtracks';
export const GAME_SOUNDTRACK_GENRE = 'Video Game';

/** True when the file or library root lives under the game-soundtracks music folder. */
export const isGameSoundtrackPath = (fileOrRootPath?: string | null) => {
  if (!fileOrRootPath) return false;
  const n = fileOrRootPath.replace(/\//g, '\\').toLowerCase();
  return n.includes(`\\${GAME_SOUNDTRACK_FOLDER}`) || n === GAME_SOUNDTRACK_FOLDER;
};

const JUNK_GENRE = /^(other|unknown(\s+genre)?|genre|various(\s+artists)?|none|n\/a|sconosciuto)$/i;
/** Drop a genre when this many or fewer playable tracks have it. */
export const RARE_GENRE_MAX = 2;

/** Fold lookalike / overly-specific tags into one display genre. */
const GENRE_MERGE: Record<string, string> = {
  'alt. rock': 'Alternative',
  'alt.rock': 'Alternative',
  'alt rock': 'Alternative',
  'alternative rock': 'Alternative',
  'alternative metal': 'Alternative',
  britpop: 'Alternative',
  'indie rock': 'Indie',
  'conscious hip hop': 'Hip-Hop',
  'east coast hip hop': 'Hip-Hop',
  'g funk': 'Hip-Hop',
  'g-funk': 'Hip-Hop',
  rap: 'Hip-Hop',
  'rap & hip-hop': 'Hip-Hop',
  'hip hop': 'Hip-Hop',
  electronica: 'Electronic',
  trance: 'Electronic',
  eurodance: 'Dance',
  'dance pop': 'Pop',
  disco: 'Pop',
  'new wave pop': 'Pop',
  'boy band': 'Pop',
  'acoustic rock': 'Rock',
  'album rock': 'Rock',
  'hard rock': 'Rock',
  'heartland rock': 'Rock',
  'melodic rock': 'Rock',
  'classic rock': 'Rock',
  'german metal': 'Industrial Metal',
  'soul and r&b': 'R&B',
  soul: 'R&B',
  'classic soundtrack': 'Soundtrack',
  musical: 'New Age',
  vocal: 'Swing',
};

export const genreClean = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  // NFKC turns lookalikes like ⅳ (U+2173) into ASCII "iv", so Alternatⅳe → Alternative.
  const first = raw.normalize('NFKC').split(/[;/,|]/)[0].replace(/^\(\d+\)/, '').trim();
  const stripped = first.replace(/^[\s<[({]+/, '').replace(/[\s>\])}]+$/, '').trim();
  if (!stripped || /^\d+$/.test(stripped) || JUNK_GENRE.test(stripped)) return '';
  const merged = GENRE_MERGE[stripped.toLowerCase()];
  if (merged) return merged;
  return first.length > 40 ? first.slice(0, 40) : first;
};

/** File tags, unless the track is from the game-soundtracks library root. */
export const genreForTrack = (raw: unknown, fileOrRootPath?: string | null) => (
  isGameSoundtrackPath(fileOrRootPath) ? GAME_SOUNDTRACK_GENRE : genreClean(raw)
);
