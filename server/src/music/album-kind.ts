/**
 * Album type (album / single / compilation / soundtrack). Detected from the title, the album
 * artist, the tracks' genres, the folder the files live in and MusicBrainz; stored on the album
 * (albums.kind) and refreshed after scans. An admin can set it by hand (albums.kindOverride).
 */
export type AlbumKind = 'album' | 'single' | 'compilation' | 'soundtrack';

export const ALBUM_KINDS: AlbumKind[] = ['album', 'single', 'compilation', 'soundtrack'];

export const isAlbumKind = (value: unknown): value is AlbumKind => (
  typeof value === 'string' && (ALBUM_KINDS as string[]).includes(value)
);

export interface IAlbumKindInput {
  title: string;
  artistName: string;
  /** Tracks on the album, and how many of them have a soundtrack genre tag. */
  trackCount?: number;
  soundtrackGenreCount?: number;
  /** Any one of the album's files: a folder named like "Soundtracks" marks the whole album. */
  filePath?: string | null;
  /** MusicBrainz release group lists "Soundtrack" as a secondary type. */
  mbSoundtrack?: boolean | null;
}

const SOUNDTRACK_TITLE = new RegExp([
  String.raw`\bsound\s?tracks?\b`,
  String.raw`\bo\.?s\.?t\b`,
  String.raw`\bmotion picture\b`,
  String.raw`\bmusic (?:from|inspired by) (?:and inspired by )?(?:the )?(?:original )?(?:film|movie|series|tv series|television series|netflix series)\b`,
  String.raw`\b(?:original|film|movie) score\b`,
].join('|'), 'i');

/** Album artist credited as the soundtrack itself ("Original Soundtrack", "OST", "Original Cast"). */
const SOUNDTRACK_ARTIST = /^(?:(?:original|motion picture|movie|film)\s+)*(?:sound\s?tracks?|score|cast(?: recording)?)$|^o\.?s\.?t\.?$/i;

/** Track genre tags (after genreClean) that mean "soundtrack". */
export const SOUNDTRACK_GENRES = ['soundtrack', 'soundtracks', 'film score', 'score', 'ost', 'original score', 'stage & screen'];

/** A folder on the path named like "Soundtracks" or "music - game soundtracks". */
const SOUNDTRACK_FOLDER = /\bsound\s?tracks?\b/i;

const folderSays = (filePath?: string | null) => {
  if (!filePath) return false;
  const dirs = filePath.split(/[/\\]/).slice(0, -1);
  return dirs.some((dir) => SOUNDTRACK_FOLDER.test(dir));
};

const isSingleTitle = (name: string) => /^\(cdm\)|\b(single|promo)\b|\b e\.?p\.?\b|\bep\b/.test(name);
const isCompilation = (title: string, artist: string) => (
  artist === 'various' || artist === 'various artists' || artist.startsWith('various artists')
  || /\b(compilation|greatest hits|best of|anthology)\b/.test(title)
);

/**
 * Order matters: an explicit "- Single" title stays a single even from a film; any soundtrack
 * signal wins over compilation, since most soundtracks are credited to "Various Artists".
 * Without a soundtrack signal it's the older rules unchanged (compilation, then single).
 */
export const albumKindInfer = (input: IAlbumKindInput): AlbumKind => {
  const title = input.title.toLowerCase();
  const artist = input.artistName.trim().toLowerCase();
  const single = isSingleTitle(title);
  const tracks = input.trackCount || 0;
  const genreShare = tracks ? (input.soundtrackGenreCount || 0) / tracks : 0;
  if (!single && (
    input.mbSoundtrack
    || SOUNDTRACK_TITLE.test(input.title)
    || SOUNDTRACK_ARTIST.test(artist)
    || genreShare >= 0.5
    || folderSays(input.filePath)
  )) return 'soundtrack';
  if (isCompilation(title, artist)) return 'compilation';
  if (single) return 'single';
  return 'album';
};

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<any> };

/**
 * Recomputes albums.kind for the given albums (all when omitted) in one query; writes only the
 * ones that changed. Returns how many changed.
 */
export const albumKindsRefresh = async (db: Queryable, albumIds?: string[]): Promise<number> => {
  if (albumIds && !albumIds.length) return 0;
  const genres = SOUNDTRACK_GENRES.map(() => '?').join(', ');
  const where = albumIds ? `WHERE a.id IN (${albumIds.map(() => '?').join(', ')})` : '';
  const rows: Array<{
    id: string; title: string; kind: string | null; mbSoundtrack: number | null; artistName: string;
    n: number; st: number; filePath: string | null;
  }> = await db.query(`
    SELECT a.id, a.title, a.kind, a.mbSoundtrack, ar.name AS artistName,
           (SELECT COUNT(*) FROM tracks t WHERE t.albumId = a.id) AS n,
           (SELECT COUNT(*) FROM tracks t WHERE t.albumId = a.id AND LOWER(t.genre) IN (${genres})) AS st,
           (SELECT f.path FROM tracks t JOIN media_files f ON f.trackId = t.id WHERE t.albumId = a.id LIMIT 1) AS filePath
      FROM albums a JOIN artists ar ON ar.id = a.artistId
      ${where}`, [...SOUNDTRACK_GENRES, ...(albumIds || [])]);
  let changed = 0;
  for (const row of rows) {
    const kind = albumKindInfer({
      title: row.title,
      artistName: row.artistName || '',
      trackCount: Number(row.n) || 0,
      soundtrackGenreCount: Number(row.st) || 0,
      filePath: row.filePath,
      mbSoundtrack: Boolean(row.mbSoundtrack),
    });
    if (kind === row.kind) continue;
    await db.query('UPDATE albums SET kind = ? WHERE id = ?', [kind, row.id]);
    changed += 1;
  }
  return changed;
};
