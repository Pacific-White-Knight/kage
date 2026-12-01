import { BadRequestException } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import { dataDirEnsure } from '../config/data-dir';

/**
 * A signed-in YouTube session for the youtube-downloader (yt-dlp --cookies): age-restricted
 * videos, fewer bot checks, Premium's 256 kbps audio. Exported from the browser as a Netscape
 * cookies.txt and uploaded in Settings > Downloader; kept in the server's data folder and never
 * sent back to the browser (only whether it's set).
 */
const fileOf = () => path.join(dataDirEnsure(), 'youtube-cookies.txt');

/** Sign-in cookies: without one of these the file is a signed-out session. */
const AUTH_NAMES = ['SAPISID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-3PAPISID', 'LOGIN_INFO', 'SID'];

interface ICookieLine {
  domain: string;
  name: string;
  expires: number;
}

const parse = (text: string) => {
  const kept: string[] = [];
  const cookies: ICookieLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const domain = parts[0].replace(/^#HttpOnly_/, '').toLowerCase();
    // Only what YouTube needs: a full browser export also holds every other site's session.
    if (!/(^|\.)(youtube\.com|google\.com)$/.test(domain.replace(/^\./, ''))) continue;
    kept.push(line);
    cookies.push({ domain, name: parts[5], expires: Number(parts[4]) || 0 });
  }
  return { kept, cookies };
};

export interface IYouTubeCookiesStatus {
  set: boolean;
  /** Has the cookies of a signed-in Google account. */
  signedIn: boolean;
  /** youtube.com / google.com cookies kept. */
  count: number;
  updatedAt: string | null;
  /** When the first sign-in cookie runs out (ISO), if they say. */
  expiresAt: string | null;
}

let cache: { mtimeMs: number; text: string } | null = null;

/** The stored cookies.txt text for the downloader, or null. */
export const youtubeCookiesText = (): string | null => {
  try {
    const stat = fs.statSync(fileOf());
    if (!cache || cache.mtimeMs !== stat.mtimeMs) cache = { mtimeMs: stat.mtimeMs, text: fs.readFileSync(fileOf(), 'utf8') };
    return cache.text.trim() ? cache.text : null;
  } catch {
    return null;
  }
};

export const youtubeCookiesStatus = (): IYouTubeCookiesStatus => {
  const text = youtubeCookiesText();
  if (!text) return { set: false, signedIn: false, count: 0, updatedAt: null, expiresAt: null };
  const { cookies } = parse(text);
  const auth = cookies.filter((row) => AUTH_NAMES.includes(row.name));
  const expiries = auth.map((row) => row.expires).filter((value) => value > 0);
  let updatedAt: string | null = null;
  try { updatedAt = fs.statSync(fileOf()).mtime.toISOString(); } catch { /* gone */ }
  return {
    set: true,
    signedIn: auth.length > 0,
    count: cookies.length,
    updatedAt,
    expiresAt: expiries.length ? new Date(Math.min(...expiries) * 1000).toISOString() : null,
  };
};

/** Save an uploaded cookies.txt: only its YouTube / Google lines, and only if it's signed in. */
export const youtubeCookiesSave = (text: string): IYouTubeCookiesStatus => {
  const { kept, cookies } = parse(String(text || ''));
  if (!cookies.length) {
    throw new BadRequestException('No youtube.com cookies in that file: export cookies.txt (Netscape format) while on youtube.com');
  }
  if (!cookies.some((row) => AUTH_NAMES.includes(row.name))) {
    throw new BadRequestException('Those cookies are signed out: sign in to YouTube in that browser window first, then export again');
  }
  const file = fileOf();
  fs.writeFileSync(file, `# Netscape HTTP Cookie File\n# YouTube session for Kage's music downloads\n${kept.join('\n')}\n`, { mode: 0o600 });
  cache = null;
  return youtubeCookiesStatus();
};

export const youtubeCookiesRemove = () => {
  try { fs.rmSync(fileOf(), { force: true }); } catch { /* already gone */ }
  cache = null;
  return youtubeCookiesStatus();
};
