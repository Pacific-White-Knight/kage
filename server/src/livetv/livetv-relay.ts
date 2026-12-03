import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { dataDirEnsure } from '../config/data-dir';
import { hlsLooksLikePlaylist, hlsRewrite } from './hls-rewrite';

/**
 * Streams pass through the server: browsers can't fetch most of them directly (no CORS, or a
 * required User-Agent / Referer), and away from home everything stays inside Tailscale. Each
 * playlist is rewritten to point at /api/livetv/relay with a signed address, so the relay only
 * fetches addresses a channel's own playlists handed out.
 */

/** Many free streams turn away anything that doesn't look like a browser. */
export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface IRelayChannel {
  id: string;
  userAgent: string | null;
  referrer: string | null;
}

let key: Buffer | null = null;

/** Kept in the data folder, so playing channels survive a server restart. */
const keyGet = () => {
  if (key) return key;
  const file = path.join(dataDirEnsure(), 'livetv-relay.key');
  try {
    const saved = fs.readFileSync(file);
    if (saved.length >= 32) key = saved;
  } catch {
    /* made below */
  }
  if (!key) {
    key = randomBytes(32);
    fs.writeFileSync(file, key);
  }
  return key;
};

const sign = (channelId: string, url: string) => createHmac('sha256', keyGet()).update(`${channelId}\n${url}`).digest('base64url').slice(0, 24);

export const relayPath = (channelId: string, url: string) => (
  `/api/livetv/relay/${encodeURIComponent(channelId)}?u=${Buffer.from(url).toString('base64url')}&s=${sign(channelId, url)}`
);

/** The address a relay link stands for, or null when it wasn't signed here. */
export const relayVerify = (channelId: string, u: string, s: string) => {
  if (!u || !s) return null;
  const url = Buffer.from(u, 'base64url').toString();
  const want = Buffer.from(sign(channelId, url));
  const got = Buffer.from(s);
  return want.length === got.length && timingSafeEqual(want, got) ? url : null;
};

const PLAYLIST_MAX = 8 * 1024 * 1024;

/** A playlist's first line; \s covers a byte order mark too. */
const M3U_HEAD = /^\s*#EXTM3U/;

/**
 * Reads a playlist body. With `sniff`, gives up (null) as soon as the first bytes aren't
 * #EXTM3U: a plain MPEG-TS channel never ends, so it can't be read to the end to find out.
 */
const playlistRead = async (body: ReadableStream<Uint8Array>, sniff: boolean) => {
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    size += value.length;
    if (sniff && chunks.length === 1 && !M3U_HEAD.test(Buffer.concat(chunks).subarray(0, 64).toString())) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    if (size > PLAYLIST_MAX) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
  }
  return Buffer.concat(chunks);
};

const fail = (res: Response, status: number, message: string) => {
  if (!res.headersSent) res.status(status).json({ message });
  else res.destroy();
};

/**
 * Fetches `url` for a channel and answers with it: a playlist rewritten through the relay, or the
 * media bytes as they come. `top`: the channel's own address, which has to be an HLS playlist.
 */
export const relayServe = async (channel: IRelayChannel, url: string, req: Request, res: Response, top: boolean) => {
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());
  const headerTimer = setTimeout(() => ctrl.abort(), 20_000);
  let upstream: globalThis.Response;
  try {
    const headers: Record<string, string> = { 'User-Agent': channel.userAgent || BROWSER_UA, Accept: '*/*' };
    if (channel.referrer) headers.Referer = channel.referrer;
    upstream = await fetch(url, { headers, redirect: 'follow', signal: ctrl.signal });
  } catch {
    clearTimeout(headerTimer);
    if (!req.destroyed) fail(res, 502, "Couldn't reach the channel");
    return;
  }
  clearTimeout(headerTimer);
  if (!upstream.ok || !upstream.body) {
    void upstream.body?.cancel().catch(() => undefined);
    fail(res, 502, `The channel's server answered ${upstream.status}`);
    return;
  }
  const type = upstream.headers.get('content-type') || '';
  const finalUrl = upstream.url || url;
  const byHeaders = hlsLooksLikePlaylist(type, finalUrl);

  if (byHeaders || top) {
    let body: Buffer | null;
    try {
      body = await playlistRead(upstream.body, !byHeaders);
    } catch {
      fail(res, 502, 'The channel stopped answering');
      return;
    }
    const text = body ? body.toString() : '';
    if (body && M3U_HEAD.test(text)) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store');
      res.send(hlsRewrite(text, finalUrl, (absolute) => relayPath(channel.id, absolute)));
      return;
    }
    if (top || !body) {
      fail(res, 415, "This channel doesn't stream HLS, so it can't play here yet");
      return;
    }
    // Labelled a playlist but isn't one (Pluto's AES keys): pass it on as it came.
    res.setHeader('Content-Type', type || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.send(body);
    return;
  }

  res.status(200);
  res.setHeader('Content-Type', type || 'application/octet-stream');
  const length = upstream.headers.get('content-length');
  if (length) res.setHeader('Content-Length', length);
  res.setHeader('Cache-Control', 'private, max-age=60');
  const stream = Readable.fromWeb(upstream.body as import('stream/web').ReadableStream<Uint8Array>);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
};
