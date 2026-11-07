/**
 * Fields the library list views filter and sort on, derived from a stored TMDB detail JSON.
 * Shared by the full detail card (LibraryService.providerPublic) and the denormalized list
 * columns on Movie, so both always agree.
 */
export interface IProviderPerson {
  name: string;
  job: 'Actor' | 'Director' | 'Creator';
}

export interface IProviderListFields {
  genres: string[];
  runtime: number | null;
  rating: string | null;
  score: number | null;
  /** Top-billed cast plus directors/creators, for people search. */
  people: IProviderPerson[];
}

const PEOPLE_CAST_LIMIT = 10;

const peopleFromRaw = (raw: Record<string, any>): IProviderPerson[] => {
  const out: IProviderPerson[] = [];
  const seen = new Set<string>();
  const add = (name: unknown, job: IProviderPerson['job']) => {
    if (typeof name !== 'string' || !name.trim()) return;
    const key = `${job}:${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name: name.trim(), job });
  };
  const crew: Array<{ job?: string; name?: string }> = raw.credits?.crew || [];
  crew.filter((row) => row.job === 'Director').forEach((row) => add(row.name, 'Director'));
  (Array.isArray(raw.created_by) ? raw.created_by : []).forEach((row: { name?: string }) => add(row.name, 'Creator'));
  const cast: Array<{ name?: string }> = raw.credits?.cast || raw.aggregate_credits?.cast || [];
  cast.slice(0, PEOPLE_CAST_LIMIT).forEach((row) => add(row.name, 'Actor'));
  return out;
};

export const providerListFieldsFromRaw = (raw: Record<string, any>): IProviderListFields => {
  const genres = Array.isArray(raw.genres)
    ? raw.genres.map((row: { name?: string }) => row.name).filter((name: unknown): name is string => Boolean(name))
    : [];
  const runtime = Number(raw.runtime || (Array.isArray(raw.episode_run_time) ? raw.episode_run_time[0] : 0)) || null;
  const score = Number(raw.vote_average) || null;
  const usDates = (raw.release_dates?.results as Array<{ iso_3166_1?: string; release_dates?: Array<{ certification?: string }> }> | undefined)
    ?.find((row) => row.iso_3166_1 === 'US');
  let rating: string | null = usDates?.release_dates?.find((row) => row.certification)?.certification || null;
  if (!rating) {
    const tv = (raw.content_ratings?.results as Array<{ iso_3166_1?: string; rating?: string }> | undefined)
      ?.find((row) => row.iso_3166_1 === 'US');
    rating = tv?.rating || null;
  }
  return { genres, runtime, rating, score, people: peopleFromRaw(raw) };
};

const EMPTY: IProviderListFields = { genres: [], runtime: null, rating: null, score: null, people: [] };

export const providerListFields = (json: string | null | undefined): IProviderListFields => {
  if (!json) return { ...EMPTY };
  try {
    return providerListFieldsFromRaw(JSON.parse(json) as Record<string, any>);
  } catch {
    return { ...EMPTY };
  }
};
