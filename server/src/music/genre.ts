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

const JUNK_GENRE = /^(other|unknown(\s+genre)?|genre|various(\s+artists)?|none|n\/a)$/i;

export const genreClean = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  // NFKC turns lookalikes like ⅳ (U+2173) into ASCII "iv", so Alternatⅳe → Alternative.
  const first = raw.normalize('NFKC').split(/[;/,|]/)[0].replace(/^\(\d+\)/, '').trim();
  const stripped = first.replace(/^[\s<[({]+/, '').replace(/[\s>\])}]+$/, '').trim();
  if (!stripped || /^\d+$/.test(stripped) || JUNK_GENRE.test(stripped)) return '';
  return first.length > 40 ? first.slice(0, 40) : first;
};

/** File tags, unless the track is from the game-soundtracks library root. */
export const genreForTrack = (raw: unknown, fileOrRootPath?: string | null) => (
  isGameSoundtrackPath(fileOrRootPath) ? GAME_SOUNDTRACK_GENRE : genreClean(raw)
);
