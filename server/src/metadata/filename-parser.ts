import path from 'path';

export interface IParsedMovie {
  kind: 'movie';
  title: string;
  year: number | null;
}

export interface IParsedEpisode {
  kind: 'episode';
  title: string;
  year: number | null;
  season: number;
  episode: number;
  /** Last episode of a multi-episode file ("S01E01-E02" -> 2). */
  episodeEnd?: number;
  /** Episode title from the name ("S01E03 - The Naked Now" -> "The Naked Now"), when present. */
  episodeTitle?: string;
}

export type IParsedName = IParsedMovie | IParsedEpisode | null;

const VIDEO_JUNK = /\b(480p|720p|1080p|2160p|4k|uhd|bluray|blu-ray|webrip|web-dl|webdl|hdtv|x264|x265|h264|h265|hevc|avc|aac|dts|truehd|atmos|hdr10|hdr|dv|remux|proper|repack|extended|directors.cut|unrated)\b/gi;
const RESOLUTION = /\b\d{3,4}x\d{3,4}\b/gi;
// Seasons can be years ("Disney Animated Shorts/S1937E13", "Season 1937").
const SEASON_DIR = /^(?:season|series|specials)\s*(?:\d{1,2}|(?:19|20)\d{2})?$/i;
/** Disc / volume folders inside a show folder ("Volume 1", "Disc 2", "DVD3"). */
const VOLUME_DIR = /^(?:vol(?:ume)?|dis[ck]|dvd|bd|cd)\s*\d{1,3}$/i;
/** A trailing volume / disc number on a folder name ("C.O.P.S. Volume2" → "C.O.P.S."). */
const VOLUME_SUFFIX = /[\s\-–—_.]*(?:vol(?:ume)?|dis[ck]|dvd|bd|cd)[\s._-]*\d{1,3}$/i;
/**
 * File names with nothing to search for: a disc, volume, rip title or bare clip number
 * ("DISC 1", "Disc 1-3", "DVD2", "VTS_01_1", "title_t00", "00001.m2ts", "Part 2").
 */
const GENERIC_NAME = new RegExp([
  '^(?:dis[ck]|dvd|bd|cd|vol(?:ume)?|title|track|chapter|part|pt|episode|ep|movie|feature|main|video|vts)',
  '(?:[ ._-]*(?:t?\\d{1,3}|of))*$',
].join(''), 'i');
const BARE_CLIP = /^0\d{3,5}$/;

/** True when a file's own name holds no title (see GENERIC_NAME); stem = name without extension. */
export const isGenericName = (stem: string): boolean => {
  const name = stem.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  return !name || GENERIC_NAME.test(name) || BARE_CLIP.test(name);
};

const EPISODE_MARKERS = [
  /^(.*?)[ ._-]*[Ss](\d{1,2}|(?:19|20)\d{2})[ ._-]?[Ee](\d{1,3})(?:[ ._]?-?[ ._]?[Ee](\d{1,3}))?/,
  /^(.*?)[ ._-]*(\d{1,2})x(\d{2,3})\b/i,
  /^(.*?)[ ._-]*Season[ ._-]*(\d{1,2})[ ._-]*Episode[ ._-]*(\d{1,3})\b/i,
];

const stripJunk = (name: string): string => name
  .replace(/[._]/g, ' ')
  .replace(RESOLUTION, ' ')
  .replace(VIDEO_JUNK, ' ')
  .replace(/\[[^\]]*]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const showTitleClean = (value: string): string => stripJunk(value).replace(/[-–—]+$/g, '').trim();

export const yearFrom = (value: string): number | null => {
  const paren = value.match(/\(((?:19|20)\d{2})\)/);
  if (paren) return Number(paren[1]);
  const match = value.match(/(?:^|[ ._-])((?:19|20)\d{2})(?:[ ._-]|$)/);
  return match ? Number(match[1]) : null;
};

const yearStrip = (title: string): string => title
  .replace(/\s*\(((?:19|20)\d{2})\)\s*/g, ' ')
  .replace(/(?:^|[ ._-])((?:19|20)\d{2})(?:[ ._-]|$)/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// Release tags left after stripJunk. Upper-case only, so title words ("Charlotte's Web") survive.
const STREAM_TAGS = /\b(WEB|AMZN|NF|DSNP|HMAX|ATVP|HULU|PCOK|DSNY|DDP?\d?(?: \d)?|AAC\d?(?: \d)?|10bit|8bit|H ?26[45])\b/g;

/** What follows the SxxEyy marker, minus release junk; generic names ("Episode 3") don't count. */
const episodeTitleFrom = (rest: string): string => {
  const title = stripJunk(rest)
    .replace(STREAM_TAGS, ' ')
    .replace(/\s-[A-Za-z0-9]+$/, '') // release group: "Title -GRP"
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:]+/, '')
    .replace(/[\s\-–—]+$/, '')
    .trim();
  if (!title || /^(episode|ep|part)\s*\d+$/i.test(title) || /^\d+$/.test(title) && title.length < 3) return '';
  return title;
};

const episodeFrom = (raw: string): IParsedEpisode | null => {
  const cleaned = raw.replace(RESOLUTION, ' ');
  for (const re of EPISODE_MARKERS) {
    const match = cleaned.match(re);
    if (!match) continue;
    const season = Number(match[2]);
    const episode = Number(match[3]);
    if (!Number.isFinite(season) || !Number.isFinite(episode) || season < 0 || episode < 1) continue;
    const title = showTitleClean(match[1] || '');
    const end = match[4] ? Number(match[4]) : NaN;
    const episodeTitle = episodeTitleFrom(cleaned.slice((match.index || 0) + match[0].length));
    return {
      kind: 'episode',
      title: yearStrip(title) || title,
      year: yearFrom(title) || yearFrom(raw),
      season,
      episode,
      ...(Number.isFinite(end) && end > episode ? { episodeEnd: end } : {}),
      ...(episodeTitle ? { episodeTitle } : {}),
    };
  }
  return null;
};

export const filenameParse = (basename: string): IParsedName => {
  const raw = basename.replace(/\.[^.]+$/, '');
  const episode = episodeFrom(raw);
  if (episode) return episode;

  const dottedYear = raw.match(/^(.*?)[ ._-](19\d{2}|20\d{2})(?:[ ._-]|$)/);
  const parenYear = raw.match(/^(.*?)\((\d{4})\)/);
  if (parenYear) {
    return { kind: 'movie', title: stripJunk(parenYear[1]), year: Number(parenYear[2]) };
  }
  if (dottedYear) {
    return { kind: 'movie', title: stripJunk(dottedYear[1]), year: Number(dottedYear[2]) };
  }

  const title = stripJunk(raw);
  if (!title) return null;
  return { kind: 'movie', title, year: null };
};

export const searchTitleFromQuery = (query: string): string => {
  const parsed = filenameParse(`${query.replace(/\.[^.]+$/, '')}.mkv`);
  if (parsed?.kind === 'episode' && parsed.title) return parsed.title;
  if (parsed?.kind === 'movie' && parsed.title) return parsed.title;
  return stripJunk(query) || query.trim();
};

/** Show name (and year) from the folders above a file, skipping "Season NN". */
export const showContextFromAncestors = (filePath: string): { title: string; year: number | null } => {
  let dir = path.dirname(filePath);
  for (let i = 0; i < 4; i += 1) {
    const name = path.basename(dir);
    if (!name || name === path.parse(dir).root) break;
    if (SEASON_DIR.test(stripJunk(name)) || VOLUME_DIR.test(stripJunk(name)) || /^s\d{1,2}$/i.test(name)) {
      dir = path.dirname(dir);
      continue;
    }
    const asFile = filenameParse(`${name.replace(VOLUME_SUFFIX, '') || name}.mkv`);
    if (asFile?.kind === 'movie' && asFile.title) {
      return { title: asFile.title, year: asFile.year };
    }
    if (asFile?.kind === 'episode' && asFile.title) {
      return { title: asFile.title, year: asFile.year };
    }
    const cleaned = stripJunk(name);
    if (cleaned) return { title: yearStrip(cleaned) || cleaned, year: yearFrom(name) };
    dir = path.dirname(dir);
  }
  return { title: '', year: null };
};

export const mediaPathParse = (filePath: string): IParsedName => {
  const parsed = filenameParse(path.basename(filePath));
  if (parsed?.kind === 'episode') {
    const ancestors = showContextFromAncestors(filePath);
    const title = parsed.title || ancestors.title;
    const year = parsed.year || ancestors.year;
    return title ? { ...parsed, title, year } : null;
  }
  if (parsed?.kind === 'movie' && !parsed.year) {
    const parent = filenameParse(`${path.basename(path.dirname(filePath))}.mkv`);
    if (parent?.kind === 'movie' && (parent.year || parent.title)) {
      return {
        kind: 'movie',
        title: parent.year ? parent.title : parsed.title,
        year: parent.year || parsed.year,
      };
    }
  }
  return parsed;
};

/**
 * A file the matcher shouldn't guess for: its name is generic ("DISC 1.mp4") and no folder
 * supplied a real title ("Movie (2010)/VTS_01_1.vob" still matches as Movie). Episode names
 * (SxxEyy) are never generic.
 */
export const isGenericFile = (filePath: string): boolean => {
  if (!isGenericName(path.parse(filePath).name)) return false;
  const parsed = mediaPathParse(filePath);
  if (parsed?.kind === 'episode') return false;
  return !parsed || isGenericName(parsed.title);
};

export const titleNormalize = (value: string): string => value
  .toLowerCase()
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

/**
 * Query words that are the initials of consecutive candidate words, spelled out ("svu" with
 * "special victims unit" in the candidate). Words the candidate already has are left alone.
 */
const acronymExpand = (query: string, candidate: string): string => {
  const words = candidate.split(' ');
  return query.split(' ').map((token) => {
    if (token.length < 2 || token.length > 6 || !/^[a-z]+$/.test(token) || words.includes(token)) return token;
    for (let i = 0; i + token.length <= words.length; i += 1) {
      const run = words.slice(i, i + token.length);
      if (run.map((word) => word[0]).join('') === token) return run.join(' ');
    }
    return token;
  }).join(' ');
};

/** The query, then the same with "and" / "&" swapped (TMDB search treats them differently). */
export const searchVariants = (query: string): string[] => {
  const swapped = /&/.test(query) ? query.replace(/\s*&\s*/g, ' and ') : query.replace(/\band\b/gi, '&');
  const clean = swapped.replace(/\s+/g, ' ').trim();
  return clean !== query ? [query, clean] : [query];
};

export const titlesSimilar =(a: string, b: string): boolean => titleScore(a, b, null, null) >= 50;

export const titleScore = (
  candidate: string,
  query: string,
  candidateYear: number | null,
  queryYear: number | null,
): number => {
  const left = titleNormalize(candidate);
  const right = titleNormalize(query);
  if (!left || !right) return 0;
  let score = 0;
  if (left === right) score += 80;
  else if (left.includes(right) || right.includes(left)) score += 50;
  else {
    // "Black Adder" = "Blackadder"; "Law & Order SVU" = "Law & Order: Special Victims Unit".
    const expanded = acronymExpand(right, left);
    if (left.replace(/ /g, '') === right.replace(/ /g, '') || expanded === left) score += 70;
    else if (expanded !== right && (left.includes(expanded) || expanded.includes(left))) score += 50;
    else return 0;
  }
  if (queryYear && candidateYear === queryYear) score += 20;
  else if (queryYear && candidateYear && Math.abs(candidateYear - queryYear) <= 1) score += 5;
  return score;
};
