/**
 * "More like this" and collections. TMDB's recommendations, keywords and the movie's collection
 * (belongs_to_collection) are kept small in the listRelated column (see relatedFields), so ranking
 * the whole library never loads or parses the full TMDB payload. Kept free of Nest/TypeORM.
 */

export interface IRelatedKeyword {
  id: number;
  name: string;
}

export interface IRelatedFields {
  /** The movie's TMDB collection ("The Lord of the Rings Collection"); null for shows. */
  collection: { id: number; name: string } | null;
  /** TMDB recommendations (TMDB ids, best first). */
  recs: number[];
  keywords: IRelatedKeyword[];
  /** False until recommendations and keywords have been fetched for this title. */
  fetched: boolean;
}

const EMPTY: IRelatedFields = { collection: null, recs: [], keywords: [], fetched: false };
const RECS_KEEP = 20;

/** TMDB's recommendations block cut down to what ranking needs (the full one is ~20 KB). */
export const recommendationsCompact = (block: unknown) => {
  const results = Array.isArray((block as { results?: unknown })?.results) ? (block as { results: unknown[] }).results : [];
  return {
    results: results
      .slice(0, RECS_KEEP)
      .map((row) => row as { id?: unknown; title?: unknown; name?: unknown })
      .filter((row) => Number.isInteger(row.id))
      .map((row) => ({ id: row.id as number, title: String(row.title || row.name || '') })),
  };
};

const keywordsFrom = (block: unknown): IRelatedKeyword[] | null => {
  if (!block || typeof block !== 'object') return null;
  // Movies: { keywords: [...] }; shows: { results: [...] }.
  const list = (block as { keywords?: unknown }).keywords ?? (block as { results?: unknown }).results;
  if (!Array.isArray(list)) return null;
  return list
    .map((row) => row as { id?: unknown; name?: unknown })
    .filter((row) => Number.isInteger(row.id) && typeof row.name === 'string' && row.name)
    .map((row) => ({ id: row.id as number, name: row.name as string }));
};

const parse = <T>(json: string | null | undefined, fallback: T): T => {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
};

/**
 * listRelated from a stored TMDB detail. A payload saved before recommendations / keywords were
 * fetched has neither, so those come from `previous` (filled by LibraryService.relatedEnsure).
 */
export const relatedFieldsFromRaw = (raw: Record<string, any>, previous?: IRelatedFields | null): IRelatedFields => {
  const coll = raw.belongs_to_collection;
  const collection = coll && Number.isInteger(coll.id) ? { id: coll.id as number, name: String(coll.name || '') } : null;
  const keywords = keywordsFrom(raw.keywords);
  if (keywords && raw.recommendations) {
    return { collection, recs: recommendationsCompact(raw.recommendations).results.map((row) => row.id), keywords, fetched: true };
  }
  return { ...EMPTY, ...(previous || {}), collection };
};

export const relatedFieldsParse = (json: string | null | undefined): IRelatedFields => ({ ...EMPTY, ...parse<Partial<IRelatedFields>>(json, {}) });

/** listRelated JSON for a row: its stored TMDB detail, keeping fetched extras it doesn't carry. */
export const relatedFieldsJson = (providerJson: string | null | undefined, previousJson: string | null | undefined): string => {
  const previous = previousJson ? relatedFieldsParse(previousJson) : null;
  const raw = parse<Record<string, any> | null>(providerJson, null);
  return JSON.stringify(raw ? relatedFieldsFromRaw(raw, previous) : { ...EMPTY, ...(previous || {}) });
};

/** One library title, as ranking sees it. */
export interface IRelatedItem {
  id: string;
  tmdbId: number | null;
  title: string;
  /** TMDB vote average: the tie-break. */
  score: number | null;
  genres: string[];
  directors: string[];
  related: IRelatedFields;
}

export interface IRelatedPick {
  id: string;
  /** Why it was picked, shown under the year: "Recommended", "Same director", "Desert · Epic". */
  reason: string;
}

/** TMDB keywords that say nothing about what a film is like. */
const KEYWORD_STOP = new Set([
  'duringcreditsstinger', 'aftercreditsstinger', 'woman director', 'based on novel or book', 'sequel', 'prequel',
  '3d', 'imax', 'live action remake', 'remake', 'black and white',
  // TMDB's mood tags: they link a horror film to a comedy ("Excited · Admiring").
  'admiring', 'adoring', 'aggressive', 'ambiguous', 'amused', 'angry', 'anxious', 'apathetic', 'appreciative',
  'approving', 'arrogant', 'assertive', 'audacious', 'awestruck', 'bewildered', 'bold', 'callous', 'cautionary',
  'celebratory', 'cheerful', 'compassionate', 'complex', 'complicated', 'condescending', 'confident', 'critical',
  'cruel', 'curious', 'cynical', 'defiant', 'demeaning', 'depressing', 'derisive', 'desperate', 'determined',
  'disappointed', 'disdainful', 'disgusted', 'dramatic', 'earnest', 'empathetic', 'enchant', 'enthusiastic',
  'excited', 'exhilarated', 'familiar', 'frantic', 'frightened', 'grim', 'hopeful', 'horrified', 'hostile',
  'humorous', 'informative', 'inspirational', 'intense', 'introspective', 'joyful', 'joyous', 'lighthearted',
  'melancholy', 'mischievous', 'mocking', 'nostalgic', 'optimistic', 'ominous', 'playful', 'pessimistic',
  'powerful', 'provocative', 'reflective', 'regretful', 'respectful', 'romantic', 'sad', 'sarcastic',
  'sentimental', 'serious', 'shocking', 'somber', 'suspenseful', 'sympathetic', 'tense', 'thoughtful',
  'tragic', 'urgent', 'vibrant', 'whimsical', 'witty', 'wonder',
]);
/** "1980s", "2010s": decade tags. */
const KEYWORD_DECADE = /^\d{4}s$/;
const keywordUseful = (name: string) => {
  const key = name.toLowerCase();
  return !KEYWORD_STOP.has(key) && !KEYWORD_DECADE.test(key);
};
/** A shared genre counts for less than a shared keyword: genres are broad. */
const GENRE_WEIGHT = 0.75;

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with']);
/** TMDB keywords are lower case: "los angeles, california" → "Los Angeles". */
const keywordLabel = (name: string) => name
  .split(',')[0]
  .trim()
  .split(/\s+/)
  .map((word, index) => (index && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
  .join(' ');

/**
 * Titles like `id`, best first: TMDB's recommendations that are in the library (in TMDB's order,
 * then titles that recommend this one), then the same director, then shared keywords (rarer
 * keywords weigh more) and genres. Ties go to the higher-rated title. `exclude` drops titles shown
 * elsewhere (the collection row).
 */
export const relatedRank = (items: IRelatedItem[], id: string, limit = 12, exclude: ReadonlySet<string> = new Set()): IRelatedPick[] => {
  const me = items.find((row) => row.id === id);
  if (!me) return [];
  const eligible = (row: IRelatedItem) => row.id !== id && !exclude.has(row.id);
  const byTmdb = new Map(items.filter((row) => row.tmdbId).map((row) => [row.tmdbId as number, row]));

  const docFreq = new Map<number, number>();
  for (const row of items) for (const kw of row.related.keywords) docFreq.set(kw.id, (docFreq.get(kw.id) || 0) + 1);
  const idf = (kwId: number) => Math.log((items.length + 1) / ((docFreq.get(kwId) || 0) + 1));
  const myKeywords = new Map(me.related.keywords.filter((kw) => keywordUseful(kw.name)).map((kw) => [kw.id, kw]));
  const myGenres = new Set(me.genres);
  const myDirectors = new Set(me.directors);

  type Hit = { row: IRelatedItem; tier: number; rank: number; reason: string };
  const hits = new Map<string, Hit>();
  const add = (hit: Hit) => {
    if (eligible(hit.row) && !hits.has(hit.row.id)) hits.set(hit.row.id, hit);
  };

  // Recommended: what TMDB suggests for this title, then titles whose suggestions include it.
  me.related.recs.forEach((tmdbId, index) => {
    const row = byTmdb.get(tmdbId);
    if (row) add({ row, tier: 0, rank: index, reason: 'Recommended' });
  });
  if (me.tmdbId) {
    for (const row of items) {
      const at = row.related.recs.indexOf(me.tmdbId);
      if (at >= 0) add({ row, tier: 0, rank: RECS_KEEP + at, reason: 'Recommended' });
    }
  }

  for (const row of items) {
    if (hits.has(row.id) || !eligible(row)) continue;
    const shared = row.related.keywords.filter((kw) => myKeywords.has(kw.id)).sort((a, b) => idf(b.id) - idf(a.id));
    const sharedGenres = row.genres.filter((genre) => myGenres.has(genre));
    const closeness = shared.reduce((sum, kw) => sum + idf(kw.id), 0) + GENRE_WEIGHT * sharedGenres.length;
    if (row.directors.some((name) => myDirectors.has(name))) {
      add({ row, tier: 1, rank: -closeness, reason: 'Same director' });
    } else if (sharedGenres.length || (!myGenres.size && shared.length)) {
      // A shared keyword alone isn't enough ("Murder" links a courtroom drama to a slasher).
      const words = shared.length ? shared.slice(0, 2).map((kw) => keywordLabel(kw.name)) : sharedGenres.slice(0, 2);
      add({ row, tier: 2, rank: -closeness, reason: words.join(' · ') });
    }
  }

  return [...hits.values()]
    .sort((a, b) => a.tier - b.tier
      || a.rank - b.rank
      || (b.row.score || 0) - (a.row.score || 0)
      || a.row.title.localeCompare(b.row.title))
    .slice(0, limit)
    .map((hit) => ({ id: hit.row.id, reason: hit.reason }));
};

/** One film of a collection, from TMDB's /collection/{id} or the library. */
export interface ICollectionPart {
  tmdbId: number | null;
  title: string;
  /** YYYY-MM-DD, or '' when TMDB has no date yet (shown last). */
  releaseDate: string;
  posterPath: string | null;
}

/** Release order; undated (announced) films go last. */
export const collectionOrder = <T extends { releaseDate: string; title: string }>(rows: T[]): T[] => [...rows].sort((a, b) => {
  if (!a.releaseDate !== !b.releaseDate) return a.releaseDate ? -1 : 1;
  return a.releaseDate.localeCompare(b.releaseDate) || a.title.localeCompare(b.title);
});
