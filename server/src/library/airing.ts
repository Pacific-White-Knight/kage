/**
 * "New episodes you're missing" on Home. TMDB stores the last episode that aired and the next one
 * on the show detail (next_episode_to_air / last_episode_to_air). Those two are copied into a small
 * column so Home never loads the full TMDB payload. A show appears when one of them aired in the
 * last 90 days and that episode has no file in the library yet. Upcoming episodes are left out.
 */

/** How far back an aired episode still counts. */
export const AIRING_PAST_DAYS = 90;

export interface IAiringEpisode {
  airDate: string;
  season: number;
  episode: number;
  title: string;
}

export interface IAiringFields {
  next: IAiringEpisode | null;
  last: IAiringEpisode | null;
}

const EMPTY: IAiringFields = { next: null, last: null };
const AIR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const episodeFrom = (row: unknown): IAiringEpisode | null => {
  if (!row || typeof row !== 'object') return null;
  const raw = row as { air_date?: unknown; season_number?: unknown; episode_number?: unknown; name?: unknown };
  const airDate = typeof raw.air_date === 'string' && AIR_DATE.test(raw.air_date) ? raw.air_date : '';
  const season = Number(raw.season_number);
  const episode = Number(raw.episode_number);
  if (!airDate || !Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1) return null;
  const title = typeof raw.name === 'string' ? raw.name.trim() : '';
  return { airDate, season, episode, title };
};

export const airingFieldsFromRaw = (raw: Record<string, unknown> | null | undefined): IAiringFields => {
  if (!raw) return { ...EMPTY };
  return {
    next: episodeFrom(raw.next_episode_to_air),
    last: episodeFrom(raw.last_episode_to_air),
  };
};

export const airingFieldsParse = (json: string | null | undefined): IAiringFields => {
  if (!json) return { ...EMPTY };
  try {
    const raw = JSON.parse(json) as { next?: IAiringEpisode | null; last?: IAiringEpisode | null };
    const one = (row: IAiringEpisode | null | undefined): IAiringEpisode | null => {
      if (!row || !AIR_DATE.test(row.airDate || '')) return null;
      if (!Number.isInteger(row.season) || row.season < 0 || !Number.isInteger(row.episode) || row.episode < 1) return null;
      return { airDate: row.airDate, season: row.season, episode: row.episode, title: typeof row.title === 'string' ? row.title : '' };
    };
    return { next: one(raw.next), last: one(raw.last) };
  } catch {
    return { ...EMPTY };
  }
};

/** Null when TMDB has neither episode, so the column stays empty and Home skips the row. */
export const airingFieldsJson = (providerJson: string | null | undefined): string | null => {
  if (!providerJson) return null;
  let raw: Record<string, unknown> | null = null;
  try { raw = JSON.parse(providerJson) as Record<string, unknown>; } catch { raw = null; }
  const fields = airingFieldsFromRaw(raw);
  if (!fields.next && !fields.last) return null;
  return JSON.stringify(fields);
};

/** Calendar day of the server (the machine the library runs on), as YYYY-MM-DD. */
export const localDateIso = (now = new Date()) => {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
};

/** airDate minus today, in calendar days. Negative means it already aired. */
export const airingDayDiff = (airDate: string, todayIso: string) => {
  const day = (iso: string) => {
    const [year, month, date] = iso.split('-').map(Number);
    return Date.UTC(year, month - 1, date) / 86_400_000;
  };
  return day(airDate) - day(todayIso);
};

/** When an aired episode came out: "Aired today", "Aired yesterday", "Aired Mon", "Aired last Mon", "Aired Nov 12". */
export const airingLabel = (airDate: string, todayIso: string) => {
  const days = airingDayDiff(airDate, todayIso);
  if (days === 0) return 'Aired today';
  if (days === -1) return 'Aired yesterday';
  const [year, month, date] = airDate.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, date));
  const weekday = WEEKDAYS[utc.getUTCDay()];
  if (days >= -6) return `Aired ${weekday}`;
  if (days === -7) return `Aired last ${weekday}`;
  return `Aired ${MONTHS[utc.getUTCMonth()]} ${utc.getUTCDate()}`;
};

/**
 * The episode to show for one series, or null. One card per show: the most recent episode that
 * aired in the last 90 days and has no file. An episode with a file is left out (it belongs in
 * Recently added / Continue watching), and so is one that hasn't aired yet. TMDB's "next" episode
 * counts once its date has passed, since the stored detail can be a few days old.
 */
export const airingPick = (
  fields: IAiringFields,
  todayIso: string,
  hasEpisode: (season: number, episode: number) => boolean,
): (IAiringEpisode & { days: number }) | null => {
  const seen = new Set<string>();
  const options: Array<IAiringEpisode & { days: number }> = [];
  for (const row of [fields.last, fields.next]) {
    if (!row) continue;
    const key = `${row.season}:${row.episode}`;
    if (seen.has(key) || hasEpisode(row.season, row.episode)) continue;
    seen.add(key);
    const days = airingDayDiff(row.airDate, todayIso);
    if (days < -AIRING_PAST_DAYS || days > 0) continue;
    options.push({ ...row, days });
  }
  options.sort((a, b) => b.days - a.days);
  return options[0] || null;
};
