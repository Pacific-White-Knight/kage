import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Relay links: the addresses a channel's playlists point at, rewritten to /api/livetv/relay and
 * signed with the server's key, so the relay only fetches what a channel itself handed out.
 * No imports beyond crypto, so `npm test -w server` can load it.
 */
export const relayLinks = (key: () => Buffer) => {
  const sign = (channelId: string, url: string) => createHmac('sha256', key()).update(`${channelId}\n${url}`).digest('base64url').slice(0, 24);

  /**
   * Links past this length get a short form. FFmpeg (mpv, the desktop player) cuts playlist URLs at
   * 4096 characters, which dropped the signature off Pluto's (their addresses carry a long JWT), so
   * every relay request failed there while browsers played fine.
   */
  const LONG_URL = 1500;
  /** Short links handed out (channel + signature → address); the oldest are forgotten first. */
  const shortLinks = new Map<string, string>();
  const SHORT_LINKS_MAX = 20_000;

  /**
   * A relay link for an address a channel's playlist pointed at: the address and its signature, or
   * for a long address just the signature, remembered here (`k`). A short link stops working when
   * the server restarts or forgets it; the player then reloads the channel and gets new ones.
   */
  const relayPath = (channelId: string, url: string) => {
    const base = `/api/livetv/relay/${encodeURIComponent(channelId)}`;
    const s = sign(channelId, url);
    const u = Buffer.from(url).toString('base64url');
    if (u.length <= LONG_URL) return `${base}?u=${u}&s=${s}`;
    const k = `${channelId}\n${s}`;
    shortLinks.delete(k);
    shortLinks.set(k, url);
    if (shortLinks.size > SHORT_LINKS_MAX) shortLinks.delete(shortLinks.keys().next().value as string);
    return `${base}?k=${s}`;
  };

  /** The address a relay link stands for, or null when it wasn't signed (or handed out) here. */
  const relayVerify = (channelId: string, u: string, s: string, k = '') => {
    if (k) return shortLinks.get(`${channelId}\n${k}`) ?? null;
    if (!u || !s) return null;
    const url = Buffer.from(u, 'base64url').toString();
    const want = Buffer.from(sign(channelId, url));
    const got = Buffer.from(s);
    return want.length === got.length && timingSafeEqual(want, got) ? url : null;
  };

  return { relayPath, relayVerify };
};
