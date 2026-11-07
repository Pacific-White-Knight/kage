/**
 * Fields the library list views filter and sort on, derived from a stored TMDB detail JSON.
 * Shared by the full detail card (LibraryService.providerPublic) and the denormalized list
 * columns on Movie, so both always agree.
 */
export interface IProviderListFields {
  genres: string[];
  runtime: number | null;
  rating: string | null;
  score: number | null;
}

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
  return { genres, runtime, rating, score };
};

export const providerListFields = (json: string | null | undefined): IProviderListFields => {
  if (!json) return { genres: [], runtime: null, rating: null, score: null };
  try {
    return providerListFieldsFromRaw(JSON.parse(json) as Record<string, any>);
  } catch {
    return { genres: [], runtime: null, rating: null, score: null };
  }
};
