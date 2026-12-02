/**
 * A pasted library: one title per line, a CSV with a title column, or JSON. Matching is separate
 * (importMatchPick) so a list can be checked without calling TMDB.
 *
 * Title comparison is the same rule as filename matching (lowercase, "&" to "and", punctuation
 * dropped). Kept here so this file stays free of other modules: the server tests load it directly.
 */

export type ImportKind = 'movie' | 'tv';

export interface IImportedTitle {
  title: string;
  year: number | null;
  /** Left unset when the line doesn't say movie or tv. The importer tries a movie first, then a show. */
  kind: ImportKind | null;
}

export const IMPORT_TITLE_MAX = 500;

export class ImportParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportParseError';
  }
}

const IMPORT_KIND_TAIL = /\s+(movie|film|tv|series|show)\s*$/i;
const YEAR_TAIL = /\s+\((\d{4})\)\s*$/;
const HEADER_TITLE = new Set(['title', 'name', 'movie', 'show']);
const HEADER_YEAR = new Set(['year', 'release year', 'releaseyear', 'release_year']);
const HEADER_KIND = new Set(['kind', 'type', 'media', 'format']);

/** "The Matrix" and "Matrix" are the same title for a key and for a TMDB hit. */
const titleNormalize = (value: string) => value
  .toLowerCase()
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

export const importTitleLoose = (title: string) => titleNormalize(title).replace(/^(the|a|an) /, '');

export const importTitleKey = (row: Pick<IImportedTitle, 'title' | 'year' | 'kind'>) => (
  `${row.kind || 'any'}|${importTitleLoose(row.title)}|${row.year ?? ''}`
);

const yearOrNull = (value: unknown): number | null => {
  const year = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isInteger(year) || year < 1880 || year > 2100) return null;
  return year;
};

const kindFrom = (value: unknown): ImportKind | null => {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return null;
  if (text === 'tv' || text === 'series' || text === 'show' || text === 'shows') return 'tv';
  if (text === 'movie' || text === 'film' || text === 'movies') return 'movie';
  return null;
};

/** One line: `The Matrix (1999)` or `The Office (2005) tv`. A leading # is a comment. */
export const importLineParse = (line: string): IImportedTitle | null => {
  let text = line.trim();
  if (!text || text.startsWith('#')) return null;
  let kind: ImportKind | null = null;
  const kindMatch = IMPORT_KIND_TAIL.exec(text);
  if (kindMatch && text.slice(0, kindMatch.index).trim()) {
    kind = /tv|series|show/i.test(kindMatch[1]) ? 'tv' : 'movie';
    text = text.slice(0, kindMatch.index).trim();
  }
  let year: number | null = null;
  const yearMatch = YEAR_TAIL.exec(text);
  if (yearMatch) {
    year = yearOrNull(yearMatch[1]);
    text = text.slice(0, yearMatch.index).trim();
  }
  text = text.replace(/^["']|["']$/g, '').trim();
  if (!text) return null;
  return { title: text.slice(0, 180), year, kind };
};

const splitCsv = (line: string): string[] => {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
};

const headerIndex = (cells: string[]) => {
  const norm = cells.map((cell) => cell.toLowerCase());
  const title = norm.findIndex((cell) => HEADER_TITLE.has(cell));
  if (title < 0) return null;
  return {
    title,
    year: norm.findIndex((cell) => HEADER_YEAR.has(cell)),
    kind: norm.findIndex((cell) => HEADER_KIND.has(cell)),
  };
};

const fromCsv = (lines: string[]): IImportedTitle[] => {
  const header = headerIndex(splitCsv(lines[0]));
  if (!header) return lines.map(importLineParse).filter((row): row is IImportedTitle => Boolean(row));
  const out: IImportedTitle[] = [];
  for (const line of lines.slice(1)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const cells = splitCsv(line);
    const title = (cells[header.title] || '').trim();
    if (!title) continue;
    out.push({
      title: title.slice(0, 180),
      year: header.year >= 0 ? yearOrNull(cells[header.year]) : null,
      kind: header.kind >= 0 ? kindFrom(cells[header.kind]) : null,
    });
  }
  return out;
};

const fromJsonValue = (value: unknown): IImportedTitle | null => {
  if (typeof value === 'string') return importLineParse(value);
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const title = String(row.title || row.name || '').trim();
  if (!title) return null;
  return {
    title: title.slice(0, 180),
    year: yearOrNull(row.year ?? row.releaseYear ?? row.release_year),
    kind: kindFrom(row.kind ?? row.type ?? row.media),
  };
};

const fromJson = (raw: string): IImportedTitle[] => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ImportParseError('That JSON could not be read.');
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (data as Record<string, unknown>).titles
        || (data as Record<string, unknown>).items
        || (data as Record<string, unknown>).movies
      : null;
  if (!Array.isArray(list)) throw new ImportParseError('That JSON needs a titles list.');
  return list.map(fromJsonValue).filter((row): row is IImportedTitle => Boolean(row));
};

const dedupe = (rows: IImportedTitle[]): IImportedTitle[] => {
  const seen = new Set<string>();
  const out: IImportedTitle[] = [];
  for (const row of rows) {
    const key = importTitleKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  if (out.length > IMPORT_TITLE_MAX) {
    throw new ImportParseError(`Too many titles (${out.length}). Import up to ${IMPORT_TITLE_MAX} at a time.`);
  }
  return out;
};

/** Blank input is an empty list. Comments and blank lines are skipped. */
export const libraryTextParse = (text: string): IImportedTitle[] => {
  const raw = text.replace(/^\uFEFF/, '').trim();
  if (!raw) return [];
  if (raw.startsWith('[') || raw.startsWith('{')) return dedupe(fromJson(raw));
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return [];
  const first = splitCsv(lines[0]);
  const csv = first.length > 1 && headerIndex(first);
  return dedupe(csv ? fromCsv(lines) : lines.map(importLineParse).filter((row): row is IImportedTitle => Boolean(row)));
};

/**
 * The TMDB hit for this line, or null when nothing is close enough to file it. A year has to be
 * within one year of the hit, so "Batman (2022)" does not become the 1989 film. Hits are already
 * in TMDB's order (most popular first) for a line with no year.
 */
export const importMatchPick = <T extends { title: string; year: number | null }>(
  row: Pick<IImportedTitle, 'title' | 'year'>,
  hits: T[],
): T | null => {
  const want = importTitleLoose(row.title);
  if (!want) return null;
  const exact = hits.filter((hit) => importTitleLoose(hit.title) === want);
  if (row.year) return exact.find((hit) => hit.year != null && Math.abs(hit.year - row.year!) <= 1) || null;
  return exact[0] || null;
};
