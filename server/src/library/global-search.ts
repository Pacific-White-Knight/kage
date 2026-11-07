/**
 * Ranking and grouping for the top-bar search. LibraryService fetches candidate rows with
 * SQL LIKE (cheap, case-insensitive for ASCII); this module ranks them the way the design
 * expects: title prefix, then word start, then anywhere in the title, then a meta-only match.
 */

export type SearchKind = 'movie' | 'show' | 'episode' | 'album' | 'artist' | 'track' | 'person';

export interface ISearchItem {
  kind: SearchKind;
  id: string;
  title: string;
  meta: string;
  imageUrl: string | null;
  href: string;
}

export interface ISearchGroup {
  total: number;
  items: ISearchItem[];
}

export interface ISearchQuickResult {
  q: string;
  movies: ISearchGroup;
  shows: ISearchGroup;
  episodes: ISearchGroup;
  music: ISearchGroup;
  people: ISearchGroup;
}

export const SEARCH_GROUP_LIMIT = 12;
const WORD_BREAK = /[\s\-–—:;,.()'"&/!?]/;

/** 0 = title starts with needle, 1 = a word starts with it, 2 = inside a word, null = no title match. */
export const titleRank = (title: string, needle: string): number | null => {
  const text = title.toLowerCase();
  const at = text.indexOf(needle);
  if (at < 0) return null;
  if (at === 0) return 0;
  // Prefer a later word-start hit over an earlier mid-word one ("Heat" in "The Heat").
  let index = at;
  while (index >= 0) {
    if (index === 0 || WORD_BREAK.test(text[index - 1])) return 1;
    index = text.indexOf(needle, index + 1);
  }
  return 2;
};

/** Escapes LIKE wildcards; pair with `ESCAPE '\'` in the SQL. */
export const likePattern = (needle: string) => `%${needle.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

export const searchNeedle = (raw: unknown) => (typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 100) : '');

/**
 * Ranks candidate rows and keeps the best `limit`. `metaText` lets a row match on something
 * other than its title (an album by a matching artist) at the lowest rank.
 */
export const rankGroup = <T>(
  rows: T[],
  needle: string,
  titleOf: (row: T) => string,
  toItem: (row: T) => ISearchItem,
  opts: { metaText?: (row: T) => string; limit?: number } = {},
): ISearchGroup => {
  const ranked: Array<{ row: T; rank: number; title: string }> = [];
  for (const row of rows) {
    const title = titleOf(row) || '';
    let rank = titleRank(title, needle);
    if (rank === null && opts.metaText && opts.metaText(row).toLowerCase().includes(needle)) rank = 3;
    if (rank !== null) ranked.push({ row, rank, title });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.title.length - b.title.length || a.title.localeCompare(b.title));
  return { total: ranked.length, items: ranked.slice(0, opts.limit ?? SEARCH_GROUP_LIMIT).map((hit) => toItem(hit.row)) };
};

export const runtimeText = (minutes: number | null | undefined) => {
  const m = Number(minutes) || 0;
  if (!m) return '';
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
};

export interface IPersonCredit {
  name: string;
  job: 'Actor' | 'Director' | 'Creator';
  titleId: string;
  title: string;
  year: number | null;
  kind: 'movie' | 'show';
}

/** Collapses per-title credits into one result per person, labelled by their main job. */
export const peopleGroup = (credits: IPersonCredit[], needle: string, limit = SEARCH_GROUP_LIMIT): ISearchGroup => {
  const byName = new Map<string, { name: string; jobs: Set<string>; titles: Map<string, { title: string; year: number | null }> }>();
  for (const credit of credits) {
    if (titleRank(credit.name, needle) === null) continue;
    let person = byName.get(credit.name);
    if (!person) {
      person = { name: credit.name, jobs: new Set(), titles: new Map() };
      byName.set(credit.name, person);
    }
    person.jobs.add(credit.job);
    person.titles.set(`${credit.kind}:${credit.titleId}`, { title: credit.title, year: credit.year });
  }
  return rankGroup([...byName.values()], needle, (person) => person.name, (person) => {
    const job = person.jobs.has('Director') ? 'Director' : person.jobs.has('Creator') ? 'Creator' : 'Actor';
    const titles = [...person.titles.values()]
      .sort((a, b) => (b.year || 0) - (a.year || 0))
      .map((row) => row.title);
    const shown = titles.slice(0, 3).join(', ') + (titles.length > 3 ? ` +${titles.length - 3}` : '');
    return {
      kind: 'person',
      id: person.name,
      title: person.name,
      meta: `${job} · ${shown}`,
      imageUrl: null,
      href: `/search?person=${encodeURIComponent(person.name)}`,
    };
  }, { limit });
};
