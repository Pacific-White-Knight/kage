/** A light XMLTV reader: just what the guide shows, for the channels asked for. */

export interface IXmltvChannel {
  id: string;
  names: string[];
  icon: string | null;
}

export interface IXmltvProgram {
  channel: string;
  start: number;
  stop: number;
  title: string;
  subtitle: string | null;
  desc: string | null;
  category: string | null;
  image: string | null;
  episode: string | null;
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export const xmlText = (raw: string) => raw
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITY[code.toLowerCase()] ?? whole;
  })
  .trim();

const attr = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? xmlText(match[2] ?? match[3] ?? '') : null;
};

const firstText = (body: string, tag: string) => {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(body);
  const text = match ? xmlText(match[1]) : '';
  return text || null;
};

/** "20261203030000 +0000" (offset optional, UTC then) → epoch ms; NaN when unreadable. */
export const xmltvTime = (raw: string | null): number => {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-])?(\d{2})?:?(\d{2})?/.exec((raw || '').trim());
  if (!match) return NaN;
  const [, y, mo, d, h, mi, s, sign, oh, om] = match;
  const utc = Date.UTC(+y, +mo - 1, +d, +h, +mi, s ? +s : 0);
  const offset = sign && oh ? (+oh * 60 + (om ? +om : 0)) * (sign === '-' ? -1 : 1) : 0;
  return utc - offset * 60_000;
};

/** "onscreen" S1E2 / "xmltv_ns" 0.1.0/1 → "S1 E2". */
const episodeRead = (body: string) => {
  const onscreen = /<episode-num\b[^>]*system=["']onscreen["'][^>]*>([\s\S]*?)<\/episode-num>/i.exec(body);
  if (onscreen) return xmlText(onscreen[1]) || null;
  const ns = /<episode-num\b[^>]*system=["']xmltv_ns["'][^>]*>([\s\S]*?)<\/episode-num>/i.exec(body);
  if (!ns) return null;
  const [season, episode] = xmlText(ns[1]).split('.').map((part) => parseInt(part.split('/')[0], 10));
  if (!Number.isFinite(season) && !Number.isFinite(episode)) return null;
  return [Number.isFinite(season) ? `S${season + 1}` : '', Number.isFinite(episode) ? `E${episode + 1}` : ''].filter(Boolean).join(' ');
};

export interface IXmltvReadOptions {
  /** Keep programs of these guide channel ids only (all when left out). */
  channels?: Set<string>;
  /** Keep programs that end after `from` and start before `to` (epoch ms). */
  from?: number;
  to?: number;
}

export const xmltvChannels = (text: string) => {
  const channels: IXmltvChannel[] = [];
  for (const match of text.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi)) {
    const id = attr(match[1], 'id');
    if (!id) continue;
    const names = [...match[2].matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi)].map((name) => xmlText(name[1])).filter(Boolean);
    const icon = /<icon\b[^>]*>/i.exec(match[2]);
    channels.push({ id, names, icon: icon ? attr(icon[0], 'src') : null });
  }
  return channels;
};

export const xmltvPrograms = (text: string, options: IXmltvReadOptions = {}) => {
  const programs: IXmltvProgram[] = [];
  const from = options.from ?? -Infinity;
  const to = options.to ?? Infinity;
  for (const match of text.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi)) {
    const head = match[1];
    const channel = attr(head, 'channel');
    if (!channel || (options.channels && !options.channels.has(channel))) continue;
    const start = xmltvTime(attr(head, 'start'));
    const stop = xmltvTime(attr(head, 'stop'));
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) continue;
    if (stop <= from || start >= to) continue;
    const body = match[2];
    const icon = /<icon\b[^>]*>/i.exec(body);
    programs.push({
      channel,
      start,
      stop,
      title: firstText(body, 'title') || 'Untitled',
      subtitle: firstText(body, 'sub-title'),
      desc: firstText(body, 'desc'),
      category: firstText(body, 'category'),
      image: icon ? attr(icon[0], 'src') : null,
      episode: episodeRead(body),
    });
  }
  return programs;
};

/** Lower case letters and digits only, without a trailing "HD": how a playlist name meets a guide one. */
export const channelNameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').replace(/(hd|fhd|uhd|4k)$/, '');
