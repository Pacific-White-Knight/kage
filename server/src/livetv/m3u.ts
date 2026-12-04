/** One entry of an M3U playlist (#EXTINF + its URL). */
export interface IM3uChannel {
  url: string;
  name: string;
  tvgId: string | null;
  tvgName: string | null;
  logo: string | null;
  group: string | null;
  number: string | null;
  userAgent: string | null;
  referrer: string | null;
}

export interface IM3uPlaylist {
  /** x-tvg-url / url-tvg of the #EXTM3U line (comma separated there). */
  guideUrls: string[];
  channels: IM3uChannel[];
}

const ATTR = /([A-Za-z0-9_-]+)="([^"]*)"/g;

const attrsRead = (text: string) => {
  const attrs: Record<string, string> = {};
  for (const match of text.matchAll(ATTR)) attrs[match[1].toLowerCase()] = match[2].trim();
  return attrs;
};

/** The title after the first comma that isn't inside quotes. */
const extinfSplit = (body: string) => {
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) return { head: body.slice(0, i), title: body.slice(i + 1).trim() };
  }
  return { head: body, title: '' };
};

const blank = (value: string | undefined) => (value && value.trim() ? value.trim() : null);

/** Kodi style options after the URL: `url|User-Agent=…&Referer=…`. */
const pipeOptions = (raw: string) => {
  const at = raw.indexOf('|');
  if (at < 0) return { url: raw, options: {} as Record<string, string> };
  const options: Record<string, string> = {};
  for (const part of raw.slice(at + 1).split('&')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      try {
        options[part.slice(0, eq).toLowerCase()] = decodeURIComponent(part.slice(eq + 1));
      } catch {
        options[part.slice(0, eq).toLowerCase()] = part.slice(eq + 1);
      }
    }
  }
  return { url: raw.slice(0, at), options };
};

/** Streams a <video> can't play however they're relayed (web pages). */
const unplayable = (url: string) => /^https?:\/\/(www\.)?(youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com)\//i.test(url);

export const m3uParse = (text: string): IM3uPlaylist => {
  const lines = text.replace(/^\s+/, '').split(/\r?\n/);
  const guideUrls: string[] = [];
  const channels: IM3uChannel[] = [];
  const seen = new Set<string>();
  let pending: { attrs: Record<string, string>; title: string } | null = null;
  let userAgent: string | null = null;
  let referrer: string | null = null;
  let group: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      const attrs = attrsRead(line);
      const list = attrs['x-tvg-url'] || attrs['url-tvg'] || '';
      for (const url of list.split(',')) if (/^https?:\/\//i.test(url.trim())) guideUrls.push(url.trim());
      continue;
    }
    if (line.startsWith('#EXTINF')) {
      const body = line.slice(line.indexOf(':') + 1);
      const { head, title } = extinfSplit(body);
      pending = { attrs: attrsRead(head), title };
      userAgent = null;
      referrer = null;
      group = null;
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:')) {
      const [key, ...rest] = line.slice('#EXTVLCOPT:'.length).split('=');
      const value = rest.join('=').trim();
      if (/^http-user-agent$/i.test(key.trim())) userAgent = value || null;
      if (/^http-referr?er$/i.test(key.trim())) referrer = value || null;
      continue;
    }
    if (line.startsWith('#EXTGRP:')) {
      group = blank(line.slice('#EXTGRP:'.length));
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!pending) continue;
    const { url, options } = pipeOptions(line);
    const entry = pending;
    pending = null;
    if (!/^https?:\/\//i.test(url) || unplayable(url) || seen.has(url)) continue;
    seen.add(url);
    const attrs = entry.attrs;
    channels.push({
      url,
      name: entry.title || attrs['tvg-name'] || url,
      tvgId: blank(attrs['tvg-id']),
      tvgName: blank(attrs['tvg-name']),
      logo: blank(attrs['tvg-logo']),
      group: blank(attrs['group-title']) ?? group,
      number: blank(attrs['tvg-chno'] || attrs['channel-number'] || attrs['tvg-num']),
      userAgent: options['user-agent'] ?? userAgent,
      referrer: options.referer ?? options.referrer ?? referrer,
    });
  }
  return { guideUrls, channels };
};
