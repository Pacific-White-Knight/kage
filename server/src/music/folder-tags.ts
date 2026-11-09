import path from 'path';

export const UNKNOWN_ARTIST = 'Unknown Artist';
export const UNKNOWN_ALBUM = 'Unknown Album';

const DISC_FOLDER = /^(disc|disk|cd)\s*\d+$/i;
const JUNK_NAME = /^(unknown|unknown artist|unknown album|various)$/i;

export const isPlaceholderName = (name?: string | null) => {
  if (!name) return true;
  const stripped = name.replace(/^[\s<[({]+/, '').replace(/[\s>\])}]+$/, '').trim();
  return !stripped || JUNK_NAME.test(stripped);
};

export type FolderAlbum = { artistName: string; albumTitle: string; year: number | null };

/** Artist + album from `Artist/Album[/Disc 1]/track` under a library root. Needs both folders. */
export const albumFromFolder = (filePath: string, rootPath?: string | null): FolderAlbum | null => {
  if (!rootPath) return null;
  const rel = path.relative(rootPath, path.dirname(filePath));
  if (!rel || rel === '.' || rel.startsWith('..')) return null;
  const parts = rel.split(/[/\\]/).filter(Boolean).filter((part) => !DISC_FOLDER.test(part));
  if (parts.length < 2) return null;
  const artistName = parts[0].trim();
  const albumTitle = parts[1].trim();
  if (isPlaceholderName(artistName) || isPlaceholderName(albumTitle)) return null;
  const yearMatch = albumTitle.match(/\((\d{4})\)$/);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  return { artistName, albumTitle, year };
};

export const tagsFromFolder = (
  artistName: string,
  albumTitle: string,
  year: number | null,
  filePath: string,
  rootPath?: string | null,
) => {
  const folder = albumFromFolder(filePath, rootPath);
  return {
    artistName: isPlaceholderName(artistName) ? (folder?.artistName || UNKNOWN_ARTIST) : artistName,
    albumTitle: isPlaceholderName(albumTitle) ? (folder?.albumTitle || UNKNOWN_ALBUM) : albumTitle,
    year: year && year > 1900 ? year : (folder?.year ?? null),
  };
};
