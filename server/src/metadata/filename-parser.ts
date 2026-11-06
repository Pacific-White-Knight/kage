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
}

export type IParsedName = IParsedMovie | IParsedEpisode | null;

const VIDEO_JUNK = /\b(480p|720p|1080p|2160p|4k|uhd|bluray|blu-ray|webrip|web-dl|webdl|hdtv|x264|x265|h264|h265|hevc|avc|aac|dts|truehd|atmos|hdr10|hdr|dv|remux|proper|repack|extended|directors.cut|unrated)\b/gi;
const RESOLUTION = /\b\d{3,4}x\d{3,4}\b/gi;
const SEASON_DIR = /^(?:season|series|specials)\s*\d{0,2}$/i;
const EPISODE_MARKERS = [
  /^(.*?)[ ._-]*[Ss](\d{1,2})[ ._-]?[Ee](\d{1,3})(?:[ ._-]?[Ee]\d{1,3})?/,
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

const episodeFrom = (raw: string): IParsedEpisode | null => {
  const cleaned = raw.replace(RESOLUTION, ' ');
  for (const re of EPISODE_MARKERS) {
    const match = cleaned.match(re);
    if (!match) continue;
    const season = Number(match[2]);
    const episode = Number(match[3]);
    if (!Number.isFinite(season) || !Number.isFinite(episode) || season < 0 || episode < 1) continue;
    const title = showTitleClean(match[1] || '');
    return {
      kind: 'episode',
      title: yearStrip(title) || title,
      year: yearFrom(title) || yearFrom(raw),
      season,
      episode,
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

const showContextFromAncestors = (filePath: string): { title: string; year: number | null } => {
  let dir = path.dirname(filePath);
  for (let i = 0; i < 4; i += 1) {
    const name = path.basename(dir);
    if (!name || name === path.parse(dir).root) break;
    if (SEASON_DIR.test(stripJunk(name)) || /^s\d{1,2}$/i.test(name)) {
      dir = path.dirname(dir);
      continue;
    }
    const asFile = filenameParse(`${name}.mkv`);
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

export const titleNormalize = (value: string): string => value
  .toLowerCase()
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

export const titlesSimilar = (a: string, b: string): boolean => titleScore(a, b, null, null) >= 50;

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
  else return 0;
  if (queryYear && candidateYear === queryYear) score += 20;
  else if (queryYear && candidateYear && Math.abs(candidateYear - queryYear) <= 1) score += 5;
  return score;
};
