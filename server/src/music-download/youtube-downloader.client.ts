import { youtubeCookiesText } from './youtube-cookies';
import { IYouTubeResult } from './youtube-match';
import { envGet } from '../config/env';

/**
 * The youtube-downloader service (Docker, project-emulation-ninja-code/youtube-dl: yt-dlp + Deno
 * behind FastAPI). POST /youtube/search, POST /youtube/download { url, audioOnly } → base64 file.
 */
export const YOUTUBE_DOWNLOADER_URL = (envGet('YOUTUBE_DOWNLOADER_URL') || 'http://localhost:3501').replace(/\/+$/, '');
const SEARCH_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

/**
 * What went wrong, which decides what the queue does:
 * - unreachable: the container isn't running → pause, resume by itself when it answers again.
 * - outdated: YouTube refuses yt-dlp (403, signature / "nsig" errors) → pause until the container
 *   is rebuilt with a newer yt-dlp.
 * - blocked: bot check / rate limit → pause until a person resumes.
 * - track: only this track (no match, video unavailable, timeout…) → that track fails.
 */
export type YouTubeFailureKind = 'unreachable' | 'outdated' | 'blocked' | 'track';

export class YouTubeDownloaderError extends Error {
  constructor(message: string, readonly kind: YouTubeFailureKind, readonly detail = '') {
    super(message);
  }
}

/**
 * yt-dlp's useful line from the service's error ("ERROR: [youtube] id: Sign in to confirm…").
 * fromApp: the service itself answered ({"detail": …}), as opposed to a proxy / crash page.
 */
const detailOf = (raw: string) => {
  let text = raw;
  let fromApp = false;
  try {
    const parsed = JSON.parse(raw) as { detail?: unknown };
    if (parsed && typeof parsed === 'object' && 'detail' in parsed) {
      fromApp = true;
      text = typeof parsed.detail === 'string' ? parsed.detail : JSON.stringify(parsed.detail);
    }
  } catch { /* plain text / HTML */ }
  const line = text.match(/ERROR:\s*(.+)/)?.[1] || text;
  return { text: line.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400), fromApp };
};

/** An age-restricted video: only that track (another upload may work), not a reason to stop. */
const AGE_RESTRICTED = /confirm your age|age[- ]restricted|inappropriate for some users/i;
const BLOCKED = /not a bot|sign in to confirm you(?!r)|http error 429|too many requests|unable to download api page|rate.?limit/i;
const OUTDATED = /http error 403|403: forbidden|nsig|signature (extraction|function)|unable to extract|please report this issue|precondition check failed|page needs to be reloaded|requested format is not available|no supported javascript runtime|js runtime/i;

/** Sorts a yt-dlp / service message into what the queue should do with it. */
export const failureKindOf = (detail: string): YouTubeFailureKind => {
  if (AGE_RESTRICTED.test(detail)) return 'track';
  if (BLOCKED.test(detail)) return 'blocked';
  if (OUTDATED.test(detail)) return 'outdated';
  return 'track';
};

/** The upload is age-restricted (YouTube wants a signed-in account for it). */
export const ageRestricted = (err: unknown) => err instanceof YouTubeDownloaderError
  && AGE_RESTRICTED.test(`${err.detail} ${err.message}`);

const failureMessage = (kind: YouTubeFailureKind, detail: string) => {
  if (AGE_RESTRICTED.test(detail)) return `Age-restricted on YouTube: only a signed-in account can download this upload. ${detail}`;
  if (kind === 'blocked') {
    return youtubeCookiesText()
      ? `YouTube is blocking downloads for now (bot check or rate limit). Wait a while, then Resume; if it keeps happening, export fresh YouTube cookies in Settings > Downloader. ${detail}`
      : `YouTube is blocking downloads for now (bot check or rate limit). Wait a while, then Resume, or add your YouTube cookies in Settings > Downloader. ${detail}`;
  }
  if (kind === 'outdated') {
    return `YouTube refused the download: the downloader's yt-dlp is probably out of date. Rebuild the youtube-downloader container `
      + `(docker compose up -d --build --no-deps youtube-downloader), then Resume. ${detail}`;
  }
  return detail;
};

const post = async <T>(pathname: string, body: unknown, timeoutMs: number): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(`${YOUTUBE_DOWNLOADER_URL}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The signed-in session from Settings > Downloader, when there is one.
      body: JSON.stringify({ ...(body as object), ...(youtubeCookiesText() ? { cookies: youtubeCookiesText() } : null) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new YouTubeDownloaderError(`YouTube downloader didn't answer within ${Math.round(timeoutMs / 60_000) || 1} min`, 'track');
    }
    const cause = (err as { cause?: { message?: string } } | null)?.cause;
    const reason = cause?.message || (err instanceof Error ? err.message : String(err));
    throw new YouTubeDownloaderError(
      `YouTube downloader isn't running at ${YOUTUBE_DOWNLOADER_URL}: start the youtube-downloader container. The queue carries on when it's back.`,
      'unreachable',
      reason,
    );
  }
  if (!res.ok) {
    const parsed = detailOf(await res.text().catch(() => ''));
    const detail = parsed.text || `HTTP ${res.status}`;
    let kind = failureKindOf(detail);
    // A gateway error that isn't the service talking: it's down or restarting.
    if (kind === 'track' && !parsed.fromApp && [502, 503, 504].includes(res.status)) kind = 'unreachable';
    throw new YouTubeDownloaderError(failureMessage(kind, detail), kind, detail);
  }
  try {
    return await res.json() as T;
  } catch {
    throw new YouTubeDownloaderError('YouTube downloader sent back something that isn’t JSON', 'track');
  }
};

export const youtubeSearch = async (query: string, limit = 10): Promise<IYouTubeResult[]> => {
  // flat: only the results page (id, title, channel, length), ~1 s instead of ~20 s for 10 results.
  const data = await post<{ results?: IYouTubeResult[] }>('/youtube/search', { query: query.slice(0, 300), limit, flat: true }, SEARCH_TIMEOUT_MS);
  return Array.isArray(data.results) ? data.results : [];
};

/** The track's audio (AAC .m4a when YouTube has it). */
export const youtubeAudio = async (url: string) => {
  const data = await post<{ videoBase64?: string; fileName?: string; mimeType?: string; videoId?: string | null; title?: string | null }>(
    '/youtube/download', { url, audioOnly: true }, DOWNLOAD_TIMEOUT_MS,
  );
  if (!data.videoBase64) throw new YouTubeDownloaderError('YouTube downloader returned no file', 'track');
  // An older container ignores audioOnly and sends the whole video: say so instead of filing a video.
  if (data.mimeType && !data.mimeType.startsWith('audio/')) {
    throw new YouTubeDownloaderError(
      'The youtube-downloader container is an older build without audio-only downloads: rebuild it, then Resume.',
      'outdated',
      `mimeType ${data.mimeType}`,
    );
  }
  const buffer = Buffer.from(data.videoBase64, 'base64');
  if (buffer.length < 10_000) throw new YouTubeDownloaderError(`YouTube downloader returned an empty file (${buffer.length} bytes)`, 'track');
  const ext = (data.fileName?.match(/\.[a-z0-9]+$/i)?.[0] || '.m4a').toLowerCase();
  return { buffer, ext, videoId: data.videoId || null, title: data.title || null };
};

export const youtubeDownloaderHealthy = async () => {
  try {
    const res = await fetch(`${YOUTUBE_DOWNLOADER_URL}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
};

export interface IYouTubePlaylistHit {
  playlistId: string;
  title: string;
  url: string;
  channel?: string | null;
  thumbnail?: string | null;
}

export interface IYouTubePlaylist {
  playlistId: string | null;
  title: string | null;
  channel: string | null;
  thumbnail: string | null;
  entries: Array<{ videoId: string; title: string; duration: number | null; channel: string | null }>;
}

/** YouTube search with the Playlists filter: albums and soundtrack playlists. */
export const youtubePlaylistSearch = async (query: string, limit = 8): Promise<IYouTubePlaylistHit[]> => {
  const data = await post<{ results?: IYouTubePlaylistHit[] }>('/youtube/playlists/search', { query: query.slice(0, 300), limit }, SEARCH_TIMEOUT_MS);
  return Array.isArray(data.results) ? data.results : [];
};

/** A playlist's videos (titles, lengths, channels), nothing downloaded. */
export const youtubePlaylist = async (playlistId: string): Promise<IYouTubePlaylist> => {
  const data = await post<IYouTubePlaylist>(
    '/youtube/playlist', { url: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}` }, SEARCH_TIMEOUT_MS,
  );
  return { ...data, entries: Array.isArray(data.entries) ? data.entries : [] };
};
