import { ITmdbPersonCredit } from '../metadata/tmdb.service';

/** TV genres that are appearances rather than roles: news, reality, talk. */
const APPEARANCE_GENRES = new Set([10763, 10764, 10767]);
const SELF_ROLE = /^(self|himself|herself|themselves|narrator \(voice\)|host)\b/i;
/** Crew jobs that aren't real work on the title. */
const IGNORED_JOBS = new Set(['Thanks', 'Special Thanks']);

/** What one person did in one title. */
export interface IPersonRole {
  /** Character name(s), e.g. "Neo" or "Maya / Mentor"; '' for crew-only or unnamed parts. */
  character: string;
  /** Crew jobs, e.g. ["Director", "Writer"]. */
  jobs: string[];
  /** TV: episodes they're credited in (0 = unknown / movie). */
  episodes: number;
}

export interface IPersonTitleCredit extends IPersonRole {
  kind: 'movie' | 'show';
  tmdbId: number;
  title: string;
  year: number | null;
  /** Full release / first air date, for ordering within a year. */
  date: string;
  posterPath: string | null;
  votes: number;
  /** Only talk / news / reality or "Self" credits: left out of the filmography. */
  appearance: boolean;
  /** In the cast (any part, named or not), not only crew. */
  acted: boolean;
}

const yearOf = (date: string | null | undefined) => {
  const year = Number(String(date || '').slice(0, 4));
  return Number.isFinite(year) && year > 0 ? year : null;
};

const roleOf = (characters: string[], jobs: string[], episodes: number): IPersonRole => ({
  character: [...new Set(characters.map((c) => c.trim()).filter(Boolean))].slice(0, 2).join(' / '),
  jobs: [...new Set(jobs)].slice(0, 3),
  episodes,
});

/** TMDB combined_credits folded to one entry per title, with everything the person did in it. */
export const personCreditsGroup = (cast: ITmdbPersonCredit[], crew: ITmdbPersonCredit[]): IPersonTitleCredit[] => {
  interface IAcc { row: ITmdbPersonCredit; characters: string[]; jobs: string[]; episodes: number; selfOnly: boolean; acted: boolean }
  const byTitle = new Map<string, IAcc>();
  const slot = (row: ITmdbPersonCredit) => {
    const key = `${row.media_type}:${row.id}`;
    let acc = byTitle.get(key);
    if (!acc) {
      acc = { row, characters: [], jobs: [], episodes: 0, selfOnly: true, acted: false };
      byTitle.set(key, acc);
    }
    return acc;
  };
  for (const row of cast) {
    if (!row?.id || (row.media_type !== 'movie' && row.media_type !== 'tv')) continue;
    const acc = slot(row);
    acc.acted = true;
    acc.characters.push(row.character || '');
    acc.episodes = Math.max(acc.episodes, Number(row.episode_count) || 0);
    if (!SELF_ROLE.test(row.character || '')) acc.selfOnly = false;
  }
  for (const row of crew) {
    if (!row?.id || (row.media_type !== 'movie' && row.media_type !== 'tv')) continue;
    if (!row.job || IGNORED_JOBS.has(row.job)) continue;
    const acc = slot(row);
    acc.jobs.push(row.job);
    acc.episodes = Math.max(acc.episodes, Number(row.episode_count) || 0);
    acc.selfOnly = false;
  }
  return [...byTitle.values()].map(({ row, characters, jobs, episodes, selfOnly, acted }) => {
    const date = row.release_date || row.first_air_date || '';
    return {
      kind: row.media_type === 'movie' ? 'movie' as const : 'show' as const,
      tmdbId: row.id,
      title: row.title || row.name || '',
      year: yearOf(date),
      date,
      posterPath: row.poster_path || null,
      ...roleOf(characters, jobs, row.media_type === 'tv' ? episodes : 0),
      votes: Number(row.vote_count) || 0,
      appearance: selfOnly || (row.genre_ids || []).some((g) => APPEARANCE_GENRES.has(g)),
      acted,
    };
  }).filter((row) => row.title);
};

/**
 * An actor's page lists only what they acted in, without their other jobs (producing, writing…).
 * Directors, writers etc. keep their crew credits.
 */
export const actingCreditsOnly = <T extends IPersonRole & { acted: boolean }>(rows: T[]): T[] =>
  rows.filter((row) => row.acted).map((row) => ({ ...row, jobs: [] }));

/** Newest first; titles without a date (usually announced, not released) go last. */
export const creditsByDate = <T extends { date: string; title: string }>(rows: T[]) => [...rows].sort((a, b) => {
  if (!a.date !== !b.date) return a.date ? -1 : 1;
  return b.date.localeCompare(a.date) || a.title.localeCompare(b.title);
});

/** Other names, Latin-script ones first (TMDB lists every transliteration), at most two. */
export const alsoKnownAsPick = (names: string[], name: string) => {
  const others = [...new Set(names.map((n) => n.trim()).filter((n) => n && n !== name))];
  const latin = others.filter((n) => /^[\p{Script=Latin}\p{N}\s.'’\-]+$/u.test(n));
  return (latin.length ? latin : others).slice(0, 2);
};

/**
 * What the person did in one title, from the TMDB payload stored with it (offline fallback when
 * TMDB can't be reached). Null when they aren't credited in it.
 */
export const personLocalCredit = (raw: Record<string, any>, personId: number) => {
  const characters: string[] = [];
  const jobs: string[] = [];
  let episodes = 0;
  let name = '';
  let acted = false;
  for (const row of raw.credits?.cast || []) {
    if (row?.id !== personId) continue;
    name ||= row.name || '';
    acted = true;
    characters.push(row.character || '');
  }
  for (const row of raw.aggregate_credits?.cast || []) {
    if (row?.id !== personId) continue;
    name ||= row.name || '';
    acted = true;
    for (const role of row.roles || []) characters.push(role.character || '');
    episodes = Math.max(episodes, Number(row.total_episode_count) || 0);
  }
  for (const row of raw.created_by || []) {
    if (row?.id !== personId) continue;
    name ||= row.name || '';
    jobs.push('Creator');
  }
  for (const row of raw.credits?.crew || []) {
    if (row?.id !== personId || !row.job || IGNORED_JOBS.has(row.job)) continue;
    name ||= row.name || '';
    jobs.push(row.job);
  }
  for (const row of raw.aggregate_credits?.crew || []) {
    if (row?.id !== personId) continue;
    name ||= row.name || '';
    for (const job of row.jobs || []) if (job.job && !IGNORED_JOBS.has(job.job)) jobs.push(job.job);
  }
  if (!name) return null;
  return { name, acted, ...roleOf(characters, jobs, episodes) };
};
