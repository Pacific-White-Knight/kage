import type { IHostUrl } from './types';

export interface IHostUrlPattern {
  hostId: string;
  label: string;
  supported: boolean;
  pattern: RegExp;
  fileId: (match: RegExpMatchArray) => string;
}

export const HOST_URL_PATTERNS: IHostUrlPattern[] = [
  {
    hostId: 'rapidgator',
    label: 'RAPIDGATOR',
    supported: true,
    pattern: /https?:\/\/(?:www\.)?(?:rapidgator\.net|rg\.to)\/file\/([a-zA-Z0-9]+)/gi,
    fileId: (match) => match[1],
  },
  {
    hostId: 'nitroflare',
    label: 'NITROFLARE',
    supported: false,
    pattern: /https?:\/\/(?:www\.)?nitroflare\.com\/view\/([A-Za-z0-9]+)/gi,
    fileId: (match) => match[1],
  },
  {
    hostId: 'ddownload',
    label: 'DDOWNLOAD',
    supported: false,
    pattern: /https?:\/\/(?:www\.)?ddownload\.com\/([A-Za-z0-9]+)/gi,
    fileId: (match) => match[1],
  },
];

export const hostLabelOf = (hostId: string | null): string => {
  if (!hostId) return 'UNKNOWN';
  return HOST_URL_PATTERNS.find((row) => row.hostId === hostId)?.label || hostId.toUpperCase();
};

export const hostSupported = (hostId: string | null): boolean =>
  Boolean(hostId && HOST_URL_PATTERNS.find((row) => row.hostId === hostId)?.supported);

const ANY_URL = /https?:\/\/[^\s<>"'()\[\]{}]+/gi;
const TRAIL_PUNCT = /[.,;:!?)]+$/;

const regexCopy = (re: RegExp) => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);

const urlTrim = (raw: string): string => raw.replace(TRAIL_PUNCT, '').replace(/&amp;/g, '&');

export const hostUrlMatch = (raw: string): IHostUrl => {
  const url = urlTrim(raw.trim());
  for (const spec of HOST_URL_PATTERNS) {
    const copy = regexCopy(spec.pattern);
    copy.lastIndex = 0;
    const match = copy.exec(url);
    if (match) {
      return { url, hostId: spec.hostId, fileId: spec.fileId(match) };
    }
  }
  return { url, hostId: null, fileId: null };
};

export const hostUrlsFromText = (text: string): IHostUrl[] => {
  if (!text) return [];
  const found: IHostUrl[] = [];
  const seen = new Set<string>();
  const push = (hit: IHostUrl) => {
    const key = urlIdentity(hit);
    if (seen.has(key)) return;
    seen.add(key);
    found.push(hit);
  };

  for (const spec of HOST_URL_PATTERNS) {
    const copy = regexCopy(spec.pattern);
    for (const match of text.matchAll(copy)) {
      const url = urlTrim(match[0]);
      push({ url, hostId: spec.hostId, fileId: spec.fileId(match) });
    }
  }

  if (found.length) return found;

  const generic = regexCopy(ANY_URL);
  for (const match of text.matchAll(generic)) {
    push(hostUrlMatch(match[0]));
  }
  return found;
};

export const supportedHostUrlsFromText = (text: string): IHostUrl[] =>
  hostUrlsFromText(text).filter((hit) => Boolean(hit.hostId));

export const urlIdentity = (hit: IHostUrl): string => {
  if (hit.hostId && hit.fileId) return `${hit.hostId}:${hit.fileId}`;
  return urlTrim(hit.url).toLowerCase();
};

export const packageKeyFromHits = (hits: IHostUrl[]): string =>
  [...new Set(hits.map(urlIdentity))].sort().join('\n');

export const packageKeyFromUrls = (urls: string[]): string =>
  packageKeyFromHits(urls.map(hostUrlMatch));
