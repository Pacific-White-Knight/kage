/**
 * Links soundtrack albums to movies by title: "Dune: Part Two (Original Motion Picture
 * Soundtrack)" → "Dune: Part Two". Worked out when a movie is opened (there are few soundtrack
 * albums), so it follows renames, Fix match and album type edits with nothing stored.
 */

/** Roman numerals as sequel numbers ("Ghostbusters II" = "Ghostbusters 2"). */
const ROMAN: Record<string, string> = {
  ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10',
};

/**
 * Title for comparing only: case, accents, punctuation, "&" and Roman sequel numbers don't
 * matter. Both sides go through it, so a word turned into a digit by mistake still compares equal.
 */
const norm = (value: string): string => value
  .toLowerCase()
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .split(' ')
  .map((word) => ROMAN[word] || word)
  .join(' ');

/**
 * norm without a leading article ("The Return of the Pink Panther" = "Return of the Pink
 * Panther"). Only a fallback: "Predator" and "The Predator" are different films.
 */
const normLoose = (value: string): string => norm(value).replace(/^(?:the|a|an) /, '');

const yearsClose = (a: number | null, b: number | null) => Boolean(a && b && Math.abs(a - b) <= 1);

const SOUNDTRACK_WORDS = String.raw`(?:original|motion picture|soundtrack|sound track|ost|o\.s\.t\.?|score|music|songs|film|movie|album|deluxe|expanded|edition|anniversary|remaster(?:ed)?|bonus tracks?|cd\s*\d+|disc\s*\d+|mixtape)`;
/** Brackets that only say what kind of release it is: "(Original Motion Picture Soundtrack)", "(CD2)"; anywhere, so "Kill Bill (Soundtrack) (Vol.1)" keeps its "(Vol.1)". */
const RELEASE_BRACKET = new RegExp(String.raw`\s*[([{][^)\]}]*\b${SOUNDTRACK_WORDS}\b[^)\]}]*[)\]}]`, 'gi');
/** ": Music From the Motion Picture", " - Original Soundtrack Album", ": The Soundtrack", ": The Album". */
const RELEASE_TAIL = /\s*(?::|\s[-–—]\s)\s*(?:the\s+)?(?:original\s+|official\s+)?(?:motion picture\s+)?(?:music|songs|score|soundtrack|sound track|ost|album)\b.*$/i;
/** Bare trailing words: "Rudy Soundtrack", "Furi OST", "… Original Soundtrack Album". */
const RELEASE_SUFFIX = /\s+(?:\(?(?:original\s+)?(?:motion picture\s+)?(?:sound\s?track|ost|o\.s\.t\.?|score)(?:\s+album)?\)?|(?:cd|disc|disk)\s*\d+)$/i;

/** The film's title inside a soundtrack album title. */
export const soundtrackCoreTitle = (albumTitle: string): string => {
  let title = albumTitle.trim();
  for (let i = 0; i < 4; i += 1) {
    const next = title.replace(RELEASE_BRACKET, '').replace(RELEASE_TAIL, '').replace(RELEASE_SUFFIX, '').trim();
    if (next === title || !next) break;
    title = next;
  }
  return title;
};

export interface ISoundtrackCandidate {
  id: string;
  title: string;
  year: number | null;
}

/**
 * How well an album fits a movie: 3 = same title; 2 = same but for a leading "The" / "A", with a
 * year at most one off; 1 = the title before a colon / dash ("Guardians of the Galaxy: Awesome
 * Mix Vol. 1") with a year at most one off; 0 = no match.
 */
export const soundtrackFit = (album: ISoundtrackCandidate, movieTitle: string, movieYear: number | null): number => {
  const movie = norm(movieTitle);
  if (!movie) return 0;
  const core = soundtrackCoreTitle(album.title);
  if (norm(core) === movie) return 3;
  const close = yearsClose(album.year, movieYear);
  if (close && normLoose(core) === normLoose(movieTitle)) return 2;
  const head = core.split(/:|\s[-–—]\s/)[0];
  if (head !== core && close && normLoose(head) === normLoose(movieTitle)) return 1;
  return 0;
};

/** Trailing disc marker: "Masters of the Universe CD1", "Straight Outta Compton (CD2)", "… [Disc 3]". */
const DISC_MARKER = /\s*[([{]?\s*(?:cd|disc|disk)\s*(\d+)\s*[)\]}]?\s*$/i;

/** The title without its disc marker, and the disc number; null when the title names no disc. */
export const discSplit = (title: string): { base: string; disc: number } | null => {
  const match = title.match(DISC_MARKER);
  if (!match || match.index === undefined || match.index === 0) return null;
  return { base: title.slice(0, match.index).trim(), disc: Number(match[1]) };
};

/**
 * Groups one soundtrack's discs stored as separate albums ("… CD1", "… CD2") so they show as one.
 * Albums without a disc marker stay on their own (two copies of the same album aren't discs).
 * Keeps the input order of the first album of each group; discs inside a group in disc order.
 */
export const soundtrackDiscGroups = <T extends { title: string }>(albums: T[]): Array<{ title: string; albums: T[] }> => {
  const groups: Array<{ title: string; key: string | null; albums: Array<{ album: T; disc: number }> }> = [];
  for (const album of albums) {
    const split = discSplit(album.title);
    const key = split ? norm(split.base) : null;
    const group = key ? groups.find((row) => row.key === key) : undefined;
    if (group && split && !group.albums.some((row) => row.disc === split.disc)) {
      group.albums.push({ album, disc: split.disc });
      continue;
    }
    groups.push({ title: split?.base || album.title, key, albums: [{ album, disc: split?.disc ?? 0 }] });
  }
  return groups.map((group) => ({
    // A lone disc keeps its full title ("… CD2" alone is still CD2).
    title: group.albums.length > 1 ? group.title : group.albums[0].album.title,
    albums: group.albums.sort((a, b) => a.disc - b.disc).map((row) => row.album),
  }));
};

/** Year distance used to pick between remakes with the same title (unknown years sort last). */
export const yearGap = (a: number | null, b: number | null): number => (a && b ? Math.abs(a - b) : 99);

/**
 * The movies a soundtrack album belongs to: the reverse of the movie page's lookup, with the same
 * rules (a title match, and with remakes under one title only the one nearest the album's year).
 */
export const soundtrackMoviesFor = <T extends { id: string; title: string; year: number | null }>(
  album: ISoundtrackCandidate,
  movies: T[],
): T[] => {
  const fits = movies
    .map((movie) => ({ movie, fit: soundtrackFit(album, movie.title, movie.year) }))
    .filter((row) => row.fit > 0);
  // Only the closest kind of match counts: with "Predator" in the library, the "Predator" album
  // doesn't also go to "The Predator".
  const best = Math.max(0, ...fits.map((row) => row.fit));
  const matched = fits.filter((row) => row.fit === best);
  return matched
    .filter(({ movie }) => !movies.some((rival) => (
      rival.id !== movie.id
      && norm(rival.title) === norm(movie.title)
      && yearGap(album.year, rival.year) < yearGap(album.year, movie.year)
    )))
    .sort((a, b) => b.fit - a.fit || yearGap(album.year, a.movie.year) - yearGap(album.year, b.movie.year))
    .map((row) => row.movie);
};
