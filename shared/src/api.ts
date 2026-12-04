import type {
  IAlbumCard, IAlbumDetail, IAppLoginResponse, IAudioCollectionDetail, IAudioLibrary, IMusicAlbumsPage, IMusicArtist, IMusicArtistDetail, IMusicGenre, IMusicHome,
  IMusicLyrics, IMusicPage, IMusicPlaylist, IMusicPlaylistDetail, IMusicRadio, IMusicSearchResult, IMusicStationTracks, IMusicTrack,
  ITrackRating, IUser, MusicAlbumSort, MusicRadioType, MusicStationKey,
  IAppRelease, IAppReleases, IEpisodeDetail, ILiveTvChannels, ILiveTvProgram, ILiveTvRecordings, ILiveTvStorage, IMovieBrowsePage, IMovieCard, IMovieCollection, IPersonDetail, ISearchQuickResult, ITmdbMovieDetail, ITmdbSeriesDetail, ITmdbTitleCard, ISeriesCard, ItemKind, IVideoHome, IVideoPlayback, IVideoPlaybackRequest, MovieBrowseStatus,
} from './types';

const queryString = (query: Record<string, unknown>) => {
  const params = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&');
  return params ? `?${params}` : '';
};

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

export interface IMoviesBrowseQuery {
  status?: MovieBrowseStatus;
  genres?: string[];
  decades?: number[];
  ratings?: string[];
  quality?: string[];
  sort?: 'added' | 'title' | 'year' | 'score' | 'runtime';
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
  facets?: boolean;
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

  const request = async <T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? timeoutMs);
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
    albums: (query: { offset?: number; limit?: number; q?: string; sort?: MusicAlbumSort; artistId?: string } = {}) =>
      request<IMusicAlbumsPage>(`/api/music/albums${queryString(query)}`),
    album: (id: string) => request<IAlbumDetail>(`/api/albums/${encodeURIComponent(id)}`),
    musicHome: () => request<IMusicHome>('/api/music/home'),
    artists: (query: { offset?: number; limit?: number; q?: string } = {}) =>
      request<IMusicPage<IMusicArtist>>(`/api/music/artists${queryString(query)}`),
    artist: (id: string) => request<IMusicArtistDetail>(`/api/music/artists/${encodeURIComponent(id)}`),
    tracks: (query: { offset?: number; limit?: number; q?: string; genre?: string; artistId?: string; sort?: 'title' | 'album' } = {}) =>
      request<IMusicPage<IMusicTrack>>(`/api/music/tracks${queryString(query)}`),
    musicSearch: (q: string) => request<IMusicSearchResult>(`/api/music/search${queryString({ q })}`),
    genres: () => request<IMusicGenre[]>('/api/music/genres'),
    likes: () => request<{ trackIds: string[] }>('/api/music/likes'),
    likeSet: (trackId: string, liked: boolean) => request<{ trackId: string; liked: boolean }>(
      `/api/music/likes/${encodeURIComponent(trackId)}`, { method: 'PUT', body: { liked } },
    ),
    ratings: () => request<{ ratings: ITrackRating[] }>('/api/music/ratings'),
    ratingSet: (trackId: string, stars: number) => request<{ trackId: string; stars: number }>(
      `/api/music/ratings/${encodeURIComponent(trackId)}`, { method: 'PUT', body: { stars } },
    ),
    playlists: () => request<IMusicPlaylist[]>('/api/music/playlists'),
    playlist: (id: string) => request<IMusicPlaylistDetail>(`/api/music/playlists/${encodeURIComponent(id)}`),
    libraryTracks: () => request<IMusicTrack[]>('/api/music/library-tracks'),
    playlistCreate: (body: { name: string; trackIds?: string[] }) =>
      request<IMusicPlaylistDetail>('/api/music/playlists', { method: 'POST', body }),
    playlistRename: (id: string, name: string) =>
      request<IMusicPlaylist>(`/api/music/playlists/${encodeURIComponent(id)}`, { method: 'PUT', body: { name } }),
    playlistDelete: (id: string) =>
      request<{ ok: boolean }>(`/api/music/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    playlistAddTracks: (id: string, trackIds: string[]) =>
      request<IMusicPlaylist>(`/api/music/playlists/${encodeURIComponent(id)}/tracks`, { method: 'POST', body: { trackIds } }),
    playlistRemoveTracks: (id: string, trackIds: string[]) =>
      request<IMusicPlaylist>(`/api/music/playlists/${encodeURIComponent(id)}/tracks/remove`, { method: 'POST', body: { trackIds } }),
    station: (key: MusicStationKey) => request<IMusicStationTracks>(`/api/music/stations/${key}`),
    radio: (type: MusicRadioType, id: string) => request<IMusicRadio>(`/api/music/radio${queryString({ type, id })}`),
    lyrics: (trackId: string) => request<IMusicLyrics>(`/api/music/tracks/${encodeURIComponent(trackId)}/lyrics`),
    albumSimilar: (albumId: string) => request<IAlbumCard[]>(`/api/music/albums/${encodeURIComponent(albumId)}/similar`),
    // Audio libraries (audiobooks, radio, comedy)
    audioLibrary: () => request<IAudioLibrary>('/api/audio-library/collections'),
    audioCollection: (id: string) => request<IAudioCollectionDetail>(`/api/audio-library/collections/${encodeURIComponent(id)}`),
    /** Every part of a collection played (true) or not (false). */
    audioPlayedSet: (id: string, played: boolean) => request<{ ok: boolean }>(
      `/api/audio-library/collections/${encodeURIComponent(id)}/played`, { method: 'PUT', body: { played } },
    ),
    /** One part played / unplayed. */
    audioPartPlayedSet: (partId: string, watched: boolean) => request<unknown>('/api/watched', {
      method: 'PUT', body: { itemKind: 'audio', itemId: partId, watched },
    }),
    // Video (kage-mobile)
    home: () => request<IVideoHome>('/api/home'),
    movie: (id: string) => request<IMovieCard>(`/api/movies/${encodeURIComponent(id)}`),
    /** "More like this", each with a `reason`; `next`: the collection's next film in the library first (post-play). */
    movieSimilar: (id: string, next = false) => request<IMovieCard[]>(`/api/movies/${encodeURIComponent(id)}/similar${next ? '?next=1' : ''}`),
    /** The movie's collection in release order (films not in the library included), or null. */
    movieCollection: (id: string) => request<IMovieCollection | null>(`/api/movies/${encodeURIComponent(id)}/collection`),
    seriesSimilar: (id: string) => request<ISeriesCard[]>(`/api/series/${encodeURIComponent(id)}/similar`),
    /** Every show (list cards: genres, counts; no seasons). */
    shows: () => request<ISeriesCard[]>('/api/series'),
    /** A show with its seasons, episodes and their files. */
    show: (id: string) => request<ISeriesCard>(`/api/series/${encodeURIComponent(id)}`),
    /** Native players get the original file (direct play), never a transcode. */
    /**
     * How to play a file. With `caps` (what the device decodes) the server plays the original when
     * it can, else transcodes to HLS (also for a lower `quality`); without, always the original.
     */
    videoPlayback: (fileId: string, options: IVideoPlaybackRequest = {}) => {
      const { startSeconds = 0, caps, quality, maxQuality, audioIndex, browser } = options;
      const query = browser
        ? {
          profile: 'browser',
          start: startSeconds > 0 ? startSeconds.toFixed(2) : undefined,
          hevc: browser.hevc ? 1 : 0,
          quality,
          audio: audioIndex || undefined,
        }
        : caps
        ? {
          profile: 'mobile',
          start: startSeconds > 0 ? startSeconds.toFixed(2) : undefined,
          codecs: caps.decoders.map((d) => `${d.codec}:${d.width}x${d.height}${d.tenBit ? ':10' : ''}`).join(','),
          hdr: caps.hdr.join(','),
          quality,
          max: maxQuality && maxQuality !== 'original' ? maxQuality : undefined,
          audio: audioIndex || undefined,
        }
        : { profile: 'native', start: Math.floor(startSeconds) || undefined };
      // A transcode can take a while to write its first segment.
      return request<IVideoPlayback>(`/api/playback/${encodeURIComponent(fileId)}${queryString(query)}`, { timeoutMs: caps || browser ? 60_000 : undefined });
    },
    /** Resume point; the server marks it watched near the end (or as `watched` says). */
    progressSave: (body: { itemKind: ItemKind; itemId: string; positionSeconds: number; durationSeconds: number; watched?: boolean }) =>
      request<unknown>('/api/progress', { method: 'PUT', body }),
    watchedSet: (itemKind: ItemKind, itemId: string, watched: boolean) =>
      request<unknown>('/api/watched', { method: 'PUT', body: { itemKind, itemId, watched } }),
    /** Filtered, sorted page of movie cards; `facets: true` adds the filter counts. */
    moviesBrowse: (query: IMoviesBrowseQuery = {}) => request<IMovieBrowsePage>(`/api/movies/browse${queryString({
      status: query.status && query.status !== 'all' ? query.status : undefined,
      genres: query.genres?.join(','),
      decades: query.decades?.join(','),
      ratings: query.ratings?.join(','),
      quality: query.quality?.join(','),
      sort: query.sort,
      dir: query.dir,
      offset: query.offset,
      limit: query.limit,
      facets: query.facets ? 1 : undefined,
    })}`),
    /** Grouped, ranked search (movies, shows, episodes, music, people). */
    searchQuick: (q: string) => request<ISearchQuickResult>(`/api/search/quick${queryString({ q })}`),
    /** Titles a person directed, created or played in (a People search result). */
    searchPerson: (name: string) =>
      request<{ name: string; movies: IMovieCard[]; series: ISeriesCard[] }>(`/api/search/person${queryString({ name })}`),
    /** A movie that isn't in the library, from TMDB (or its library id when it is). */
    tmdbMovie: (tmdbId: number) => request<ITmdbMovieDetail>(`/api/tmdb/movies/${tmdbId}`),
    /** A show that isn't in the library, from TMDB (or its library id when it is). */
    tmdbSeries: (tmdbId: number) => request<ITmdbSeriesDetail>(`/api/tmdb/tv/${tmdbId}`),
    /** "More like this" for a movie that isn't in the library: TMDB's, none of the library's. */
    tmdbMovieSimilar: (tmdbId: number) => request<ITmdbTitleCard[]>(`/api/tmdb/movies/${tmdbId}/similar`),
    /** The collection of a movie that isn't in the library, or null. */
    tmdbMovieCollection: (tmdbId: number) => request<IMovieCollection | null>(`/api/tmdb/movies/${tmdbId}/collection`),
    /** "More like this" for a show that isn't in the library: TMDB's, none of the library's. */
    tmdbSeriesSimilar: (tmdbId: number) => request<ITmdbTitleCard[]>(`/api/tmdb/tv/${tmdbId}/similar`),
    /** Episode page: the episode, its guest stars and crew, and the rest of its season. */
    episode: (id: string) => request<IEpisodeDetail>(`/api/episodes/${encodeURIComponent(id)}`),
    /** Person page: TMDB profile and the person's titles in the library. */
    person: (tmdbId: number) => request<IPersonDetail>(`/api/people/${tmdbId}`),
    /** Removes one playback state (a Continue watching entry) by its history id. */
    historyRemove: (id: string) => request<{ ok: boolean }>(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** Admin: fetch the title's metadata again. */
    titleRefresh: (kind: 'movie' | 'series', id: string) =>
      request<unknown>(`/api/${kind === 'movie' ? 'movies' : 'series'}/${encodeURIComponent(id)}/refresh`, { method: 'POST' }),
    /** Admin: every file of the title goes back to Unmatched. */
    titleUnmatch: (kind: 'movie' | 'series', id: string) =>
      request<unknown>(`/api/${kind === 'movie' ? 'movies' : 'series'}/${encodeURIComponent(id)}/unmatch`, { method: 'POST' }),
    /** Public: whether setup is needed, and the profiles on this server. */
    authStatus: () => request<{ setupRequired: boolean; users: IUser[] }>('/api/auth/status'),
    /** Moves this session (cookie or app token) to another profile. */
    profileSwitch: (userId: string) => request<{ user: IUser }>('/api/auth/switch', { method: 'POST', body: { userId } }),

    /** Live TV: every channel (enabled sources, guide order) with what's on now. */
    liveChannels: () => request<ILiveTvChannels>('/api/livetv/channels'),
    /** Programs of up to 120 channels between two epoch-ms times (at most 12 hours apart). */
    livePrograms: (channelIds: string[], from: number, to: number) => request<Record<string, ILiveTvProgram[]>>(
      `/api/livetv/programs${queryString({ channels: channelIds.join(','), from: String(from), to: String(to) })}`,
    ),
    liveFavoriteSet: (channelId: string, favorite: boolean) => request<unknown>(
      `/api/livetv/channels/${encodeURIComponent(channelId)}/favorite`, { method: 'PUT', body: { favorite } },
    ),
    /** The channel's HLS playlist, through the server's relay (sign the request like the API's). */
    /** `remux`: the fallback, the channel repackaged as HLS by ffmpeg on the server. */
    liveStreamUrl: (channelId: string, kind: 'hls' | 'ts' | 'remux' = 'hls') => absolute(
      `/api/livetv/channels/${encodeURIComponent(channelId)}/${kind === 'hls' ? 'stream.m3u8' : kind === 'ts' ? 'stream.ts' : 'remux/index.m3u8'}`,
    ),
    /** Recordings (scheduled, recording, recorded) and series rules; each action answers with the new state. */
    liveRecordings: () => request<ILiveTvRecordings>('/api/livetv/recordings'),
    liveStorage: () => request<ILiveTvStorage>('/api/livetv/recordings/storage'),
    /** Record one airing (a program's channel and start, epoch ms). */
    liveRecord: (channelId: string, start: number) => request<ILiveTvRecordings>('/api/livetv/recordings', { method: 'POST', body: { channelId, start } }),
    /** Cancels a scheduled recording (skips a series airing) or stops one in progress. */
    liveRecordingCancel: (id: string) => request<ILiveTvRecordings>(`/api/livetv/recordings/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
    /** Deletes a finished recording and its file. */
    liveRecordingDelete: (id: string) => request<ILiveTvRecordings>(`/api/livetv/recordings/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** Record every airing of that program's title on that channel. */
    liveSeriesAdd: (channelId: string, start: number) => request<ILiveTvRecordings>('/api/livetv/series', { method: 'POST', body: { channelId, start } }),
    liveSeriesRemove: (id: string) => request<ILiveTvRecordings>(`/api/livetv/series/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** The newest release's apps (to update this app from the server). */
    appReleases: () => request<IAppReleases>('/api/updates/apps'),
    /** An audio library part (audiobook chapter, radio episode), as stored. */
    audioPartUrl: (partId: string) => absolute(`/api/audio-library/parts/${encodeURIComponent(partId)}/stream`),
  };
};

export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * The release of `app` newer than the installed one (Android: by versionCode), or null. `installed`
 * is the running app's versionCode (expo-application's nativeBuildVersion).
 */
export const appUpdateFor = (releases: IAppReleases | null | undefined, app: IAppRelease['app'], installed: number | string | null | undefined) => {
  const release = releases?.apps.find((r) => r.app === app);
  const current = Number(installed);
  // Not offered until the server has the file, so the download starts at once.
  if (!release || release.ready === false || !release.versionCode || !Number.isFinite(current) || current <= 0) return null;
  return release.versionCode > current ? release : null;
};
