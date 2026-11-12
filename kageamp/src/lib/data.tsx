import {
  IAlbumCard, IAlbumDetail, IMusicAlbumDetail, IMusicArtist, IMusicArtistDetail, IMusicGenre, IMusicPage, IMusicPlaylist,
  IMusicPlaylistDetail, IMusicSearchResult, IMusicTrack,
} from '@media-ninja/shared';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useConnection } from '@/lib/connection';
import { useApi, useSession } from '@/lib/session';
import { AudioEngine, IDownload, IDownloadStorage } from '@modules/audio-engine';

/**
 * The phone's library copy (synced natively from /api/music/sync) + offline mode + downloads.
 *
 * Screens read the copy when it's there (instant, works without signal) and fall back to the
 * server before the first sync. Local query keys start with 'lib' so a sync or a finished
 * download refreshes them all.
 */

const SYNC_MIN_GAP_MS = 2 * 60_000;

interface ILibraryContext {
  /** The copy has data (first sync done). */
  ready: boolean;
  syncing: boolean;
  sync: () => Promise<void>;
  /** Offline mode switched on in settings. */
  forced: boolean;
  setForced: (on: boolean) => void;
  wifiOnly: boolean;
  setWifiOnly: (on: boolean) => void;
  /** Server unreachable (from the health check). */
  networkOffline: boolean;
  /** Either of the above: only downloaded music plays. */
  offline: boolean;
  downloads: IDownload[];
  storage: IDownloadStorage | null;
}

const LibraryContext = createContext<ILibraryContext | null>(null);

export const LibraryProvider = ({ children }: { children: ReactNode }) => {
  const { state } = useSession();
  const { online } = useConnection();
  const client = useQueryClient();
  const [ready, setReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [forced, setForcedState] = useState(false);
  const [wifiOnly, setWifiOnlyState] = useState(true);
  const [downloads, setDownloads] = useState<IDownload[]>([]);
  const [storage, setStorage] = useState<IDownloadStorage | null>(null);
  const lastSync = useRef(0);
  const doneTotal = useRef(-1);
  const signedIn = state.status === 'signedIn';

  const refreshStatus = useCallback(async () => {
    const status = await AudioEngine.libStatus().catch(() => null);
    setReady(!!status && status.tracks > 0);
  }, []);

  const sync = useCallback(async () => {
    lastSync.current = Date.now();
    setSyncing(true);
    try {
      const result = await AudioEngine.libSync();
      if (result.changed) await client.invalidateQueries({ queryKey: ['lib'] });
    } catch {
      /* offline: keep the copy we have */
    } finally {
      setSyncing(false);
      await refreshStatus();
    }
  }, [client, refreshStatus]);

  const refreshDownloads = useCallback(async () => {
    const [list, store] = await Promise.all([AudioEngine.dlList().catch(() => null), AudioEngine.dlStorage().catch(() => null)]);
    if (list) {
      setDownloads(list);
      // A finished track changes "downloaded" badges and the Downloaded filter everywhere.
      const done = list.reduce((sum, d) => sum + d.doneCount, 0);
      if (doneTotal.current >= 0 && done !== doneTotal.current) void client.invalidateQueries({ queryKey: ['lib'] });
      doneTotal.current = done;
    }
    if (store) setStorage(store);
  }, [client]);

  useEffect(() => {
    if (!signedIn) return undefined;
    // Kick off after mount: status, downloads, settings, then a sync with the server.
    const kickoff = setTimeout(() => {
      void refreshStatus();
      void refreshDownloads();
      AudioEngine.getOfflineSettings().then((s) => { setForcedState(s.offlineMode); setWifiOnlyState(s.wifiOnly); }).catch(() => {});
      void sync();
    }, 0);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subs = [
      AudioEngine.addListener('onLibrary', () => {
        void client.invalidateQueries({ queryKey: ['lib'] });
        void refreshStatus();
      }),
      AudioEngine.addListener('onDownloads', () => {
        if (timer) return;
        timer = setTimeout(() => { timer = null; void refreshDownloads(); }, 300);
      }),
    ];
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active' && Date.now() - lastSync.current > SYNC_MIN_GAP_MS) void sync();
      if (next === 'active') void refreshDownloads();
    });
    return () => {
      subs.forEach((sub) => sub.remove());
      appState.remove();
      clearTimeout(kickoff);
      if (timer) clearTimeout(timer);
    };
  }, [signedIn, sync, refreshStatus, refreshDownloads, client]);

  // Back online: catch up with changes made on the server meanwhile.
  useEffect(() => {
    if (!online || !signedIn) return undefined;
    const later = setTimeout(() => { if (Date.now() - lastSync.current > 30_000) void sync(); }, 0);
    return () => clearTimeout(later);
  }, [online, signedIn, sync]);

  const setForced = useCallback((on: boolean) => {
    setForcedState(on);
    void AudioEngine.setOfflineMode(on).catch(() => {});
    void client.invalidateQueries({ queryKey: ['lib'] });
  }, [client]);

  const setWifiOnly = useCallback((on: boolean) => {
    setWifiOnlyState(on);
    void AudioEngine.setWifiOnly(on).catch(() => {});
  }, []);

  const networkOffline = !online;
  const value = useMemo(() => ({
    ready, syncing, sync, forced, setForced, wifiOnly, setWifiOnly, networkOffline, offline: forced || networkOffline, downloads, storage,
  }), [ready, syncing, sync, forced, setForced, wifiOnly, setWifiOnly, networkOffline, downloads, storage]);

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
};

export const useLibrary = () => {
  const value = useContext(LibraryContext);
  if (!value) throw new Error('useLibrary must be used inside LibraryProvider');
  return value;
};

// ---------- converters ----------

/** Server album detail → the app's album shape (tracks with files only, as IMusicTrack). */
export const albumFromServer = (album: IAlbumDetail): IMusicAlbumDetail => ({
  ...album,
  audioSummary: album.audioSummary ?? null,
  moreBy: album.moreBy ?? [],
  tracks: album.tracks.filter((t) => t.files?.length).map((t) => ({
    id: t.id,
    title: t.title,
    duration: t.duration,
    trackNumber: t.trackNumber,
    discNumber: t.discNumber,
    genre: t.genre ?? null,
    albumId: album.id,
    albumTitle: album.title,
    artistId: t.artistId || album.artistId || '',
    artistName: t.artistName || album.artistName,
    coverUrl: t.coverUrl || album.coverUrl,
    coverColor: t.coverColor ?? album.coverColor ?? null,
    loudness: t.loudness ?? null,
    peak: t.peak ?? null,
  })),
});

// ---------- hooks (local first, server fallback) ----------

const PAGE = 60;
const nextOffset = (last: IMusicPage<unknown>) => (last.offset + last.limit < last.total ? last.offset + last.limit : undefined);

export const useAlbumDetail = (id: string | null | undefined) => {
  const api = useApi();
  const { ready, networkOffline } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'album', id, ready],
    enabled: !!id,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<IMusicAlbumDetail> => {
      if (ready) {
        const local = await AudioEngine.libAlbum(id as string) as IMusicAlbumDetail | null;
        if (local || networkOffline) {
          if (!local) throw new Error('This album isn’t on your phone');
          return local;
        }
      }
      return albumFromServer(await api.album(id as string));
    },
  });
};

export const useArtistDetail = (id: string) => {
  const api = useApi();
  const { ready, offline } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'artist', id, ready, offline],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<IMusicArtistDetail> => {
      // Online: the server knows Popular from your plays. Offline: the library copy.
      if (!offline) {
        try {
          return await api.artist(id);
        } catch (err) {
          if (!ready) throw err;
        }
      }
      const local = await AudioEngine.libArtist(id) as IMusicArtistDetail | null;
      if (!local) throw new Error('This artist isn’t on your phone');
      return local;
    },
  });
};

export const usePlaylistDetail = (id: string) => {
  const api = useApi();
  const { ready } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'playlist', id, ready],
    queryFn: async (): Promise<IMusicPlaylistDetail> => {
      if (ready) {
        const local = await AudioEngine.libPlaylist(id) as IMusicPlaylistDetail | null;
        if (local) return local;
      }
      return api.playlist(id);
    },
  });
};

export const usePlaylists = (enabled = true) => {
  const api = useApi();
  const { ready } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'playlists', ready],
    enabled,
    queryFn: async (): Promise<IMusicPlaylist[]> => (ready ? AudioEngine.libPlaylists() as Promise<IMusicPlaylist[]> : api.playlists()),
  });
};

type LibKind = 'albums' | 'artists' | 'tracks';

/** How a library list is ordered and narrowed (the library copy's names; see library-view). */
export interface ILibListQuery {
  sort?: string;
  desc?: boolean;
  liked?: boolean;
  genre?: string;
  ratings?: number[];
}

/**
 * Library tabs: paged, sorted and filtered by the library copy (A–Z from the server before the
 * first sync), optionally downloaded only.
 */
export const useLibraryPages = <T, >(kind: LibKind, opts: { downloadedOnly: boolean; enabled: boolean; artistId?: string; list?: ILibListQuery }) => {
  const api = useApi();
  const { ready, offline } = useLibrary();
  const downloadedOnly = opts.downloadedOnly || offline;
  const list = opts.list ?? {};
  return useInfiniteQuery({
    queryKey: ['lib', kind, downloadedOnly, ready, opts.artistId ?? null, list],
    enabled: opts.enabled,
    initialPageParam: 0,
    getNextPageParam: nextOffset,
    // Re-sorting keeps the old list up until the new one is there (no flash of the spinner).
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<IMusicPage<T>> => {
      const limit = kind === 'tracks' ? 100 : PAGE;
      if (ready) {
        const query = { offset: pageParam, limit, sort: 'title', ...list, downloadedOnly, artistId: opts.artistId };
        if (kind === 'albums') return AudioEngine.libAlbums(query) as Promise<IMusicPage<T>>;
        if (kind === 'artists') return AudioEngine.libArtists(query) as Promise<IMusicPage<T>>;
        return AudioEngine.libTracks(query) as Promise<IMusicPage<T>>;
      }
      if (downloadedOnly) return { items: [], total: 0, offset: 0, limit };
      if (kind === 'albums') return api.albums({ sort: 'title', offset: pageParam, limit }) as Promise<IMusicPage<T>>;
      if (kind === 'artists') return api.artists({ offset: pageParam, limit }) as Promise<IMusicPage<T>>;
      return api.tracks({ offset: pageParam, limit }) as Promise<IMusicPage<T>>;
    },
  });
};

/** The whole sorted, filtered Tracks list (playing from the Library plays all of it, not just the loaded pages). */
export const libraryTrackList = async (downloadedOnly: boolean, list: ILibListQuery): Promise<IMusicTrack[]> =>
  ((await AudioEngine.libTracks({ sort: 'title', ...list, downloadedOnly, limit: 5000 })) as IMusicPage<IMusicTrack>).items;

/** Star counts and genres for the Tracks chips (library copy only). */
export const useTrackFacets = (downloadedOnly: boolean, filters: { liked: boolean; genre: string | null }, enabled: boolean) => {
  const { ready, offline } = useLibrary();
  const dl = downloadedOnly || offline;
  return useQuery({
    queryKey: ['lib', 'trackFacets', dl, filters.liked, filters.genre, ready],
    enabled: enabled && ready,
    placeholderData: (prev) => prev,
    queryFn: () => AudioEngine.libTrackFacets({ downloadedOnly: dl, liked: filters.liked, genre: filters.genre ?? undefined }),
  });
};

/** Every track by an artist in album order (Play / Shuffle on the artist page). */
export const artistTracks = async (api: ReturnType<typeof useApi>, artistId: string, ready: boolean, offline: boolean): Promise<IMusicTrack[]> => {
  if (ready && offline) {
    return ((await AudioEngine.libTracks({ artistId, sort: 'album', limit: 500, downloadedOnly: true })) as IMusicPage<IMusicTrack>).items;
  }
  try {
    return (await api.tracks({ artistId, sort: 'album', limit: 200 })).items;
  } catch (err) {
    if (!ready) throw err;
    return ((await AudioEngine.libTracks({ artistId, sort: 'album', limit: 500 })) as IMusicPage<IMusicTrack>).items;
  }
};

export const useSearch = (needle: string) => {
  const api = useApi();
  const { ready, offline } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'search', needle, ready, offline],
    enabled: !!needle,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<IMusicSearchResult> => (
      ready ? AudioEngine.libSearch(needle, offline) as Promise<IMusicSearchResult> : api.musicSearch(needle)
    ),
  });
};

export const useGenres = () => {
  const api = useApi();
  const { ready } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'genres', ready],
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<IMusicGenre[]> => (ready ? AudioEngine.libGenres() as Promise<IMusicGenre[]> : api.genres()),
  });
};

/** Downloaded albums, newest first (Home's "Recently added" when offline). */
export const useDownloadedAlbums = (enabled: boolean) => {
  const { ready } = useLibrary();
  return useQuery({
    queryKey: ['lib', 'downloadedAlbums', ready],
    enabled: enabled && ready,
    queryFn: async () => ((await AudioEngine.libAlbums({ sort: 'added', downloadedOnly: true, limit: 12 })) as IMusicPage<IAlbumCard>).items,
  });
};

/** Downloaded music for "Shuffle all" offline / falling back when the server goes away. */
export const downloadedTracks = async (): Promise<IMusicTrack[]> =>
  ((await AudioEngine.libTracks({ downloadedOnly: true, limit: 2000 })) as IMusicPage<IMusicTrack>).items;

// ---------- downloads ----------

export const downloadKey = (kind: 'album' | 'playlist' | 'audio', id: string) => `${kind}:${id}`;

/** One album's / playlist's download (or undefined), for its page's download button. */
export const useDownload = (kind: 'album' | 'playlist' | 'audio', id: string | undefined) => {
  const { downloads } = useLibrary();
  return id ? downloads.find((d) => d.key === downloadKey(kind, id)) : undefined;
};

/** Is an artist "available" offline (any downloaded track)? */
export const artistAvailable = (artist: Pick<IMusicArtist, 'downloadedCount'>) => (artist.downloadedCount ?? 0) > 0;
