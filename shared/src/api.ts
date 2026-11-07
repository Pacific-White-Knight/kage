import type { IAlbumDetail, IAppLoginResponse, IMusicAlbumsPage, IUser, MusicAlbumSort } from './types';

/**
 * Token-based API client for apps (mobile, desktop shells). The web app keeps its own
 * cookie-based helper in web/src/api.ts.
 */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface IApiClientOptions {
  /** e.g. http://192.168.1.20:18470 (no trailing slash needed). */
  baseUrl: string;
  token?: string | null;
  /** Abort requests after this many ms (default 15s). */
  timeoutMs?: number;
}

export const serverUrlNormalize = (raw: string): string => {
  let url = raw.trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  url = url.replace(/\/+$/, '');
  // Bare host or IP: default to the server's port.
  if (!/:\d+$/.test(url.replace(/^https?:\/\//i, '').split('/')[0])) url = `${url}:18470`;
  return url;
};

export const createApiClient = ({ baseUrl, token, timeoutMs = 15000 }: IApiClientOptions) => {
  const base = baseUrl.replace(/\/+$/, '');

  const request = async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        method: init.method || 'GET',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === 'AbortError';
      throw new ApiError(aborted ? 'The server took too long to answer' : 'Could not reach the server', 0);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let message = res.statusText || `HTTP ${res.status}`;
      try {
        const data = await res.json();
        const raw = data?.message || data?.error;
        if (raw) message = Array.isArray(raw) ? raw.join(', ') : String(raw);
      } catch {
        /* not JSON */
      }
      throw new ApiError(message, res.status);
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  };

  /** Absolute URL for a server-relative path such as an image or audio URL. */
  const absolute = (path: string) => (/^https?:\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`);

  return {
    baseUrl: base,
    token: token || null,
    absolute,
    /** Artwork scaled server-side to roughly `width` px (snaps to a fixed ladder). */
    imageUrl: (path: string | null | undefined, width?: number): string | null => {
      if (!path) return null;
      // Drop any earlier ?w= (queue artwork URLs are already sized) before adding this one.
      const url = absolute(path).replace(/([?&])w=\d+&?/, '$1').replace(/[?&]$/, '');
      return width ? `${url}${url.includes('?') ? '&' : '?'}w=${Math.round(width)}` : url;
    },
    /** Original file when the phone can decode it, otherwise a cached server transcode. */
    audioUrl: (trackId: string, bitrate?: 128 | 192 | 256 | 320) => absolute(`/api/audio/${encodeURIComponent(trackId)}${bitrate ? `?bitrate=${bitrate}` : ''}`),
    health: () => request<{ ok?: boolean }>('/api/health'),
    login: (username: string, password: string, deviceName: string) => request<IAppLoginResponse>('/api/auth/login', {
      method: 'POST',
      body: { username, password, client: 'app', deviceName },
    }),
    logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
    me: () => request<{ user: IUser }>('/api/auth/me'),
    albums: (query: { offset?: number; limit?: number; q?: string; sort?: MusicAlbumSort; artistId?: string } = {}) => {
      const params = Object.entries(query)
        .filter(([, value]) => value !== undefined && value !== '')
        .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
        .join('&');
      return request<IMusicAlbumsPage>(`/api/music/albums${params ? `?${params}` : ''}`);
    },
    album: (id: string) => request<IAlbumDetail>(`/api/albums/${encodeURIComponent(id)}`),
  };
};

export type ApiClient = ReturnType<typeof createApiClient>;
