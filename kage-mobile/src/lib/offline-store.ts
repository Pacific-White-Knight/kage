import type { ApiClient, IMediaFile, IMovieCard, IPlayback, ISeriesCard, IVideoPlayback } from '@media-ninja/shared';
import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';

/**
 * What's needed to browse and play downloads with no server, kept on the device:
 * - each downloaded title's detail JSON (the movie, or the show with its seasons and episodes);
 * - each downloaded file's playback info (`api.videoPlayback`: title, segments, next file);
 * - the title's artwork (poster, backdrop, episode stills, cast photos) as local files.
 *
 * The index is one JSON file in the app's documents folder (`offline/index.json`), images sit in
 * `offline/images/`. The video files themselves are Media3's (modules/kage-player). A title and its
 * images go when its last download is removed.
 */
export type TitleKind = 'movie' | 'show';

export interface IStoredFile {
  fileId: string;
  titleKind: TitleKind;
  titleId: string;
  itemKind: 'movie' | 'episode';
  /** Movie id or episode id (what the resume point belongs to). */
  itemId: string;
  seasonNumber?: number;
  episodeNumber?: number;
  /** Bytes, from the server's file list. */
  size: number;
  /** "Severance S2 · E4" (notifications). */
  label: string;
  addedAt: number;
  playback?: IVideoPlayback;
}

export interface IStoredTitle {
  kind: TitleKind;
  id: string;
  movie?: IMovieCard;
  show?: ISeriesCard;
  /** Server image paths this title downloaded. */
  images: string[];
  savedAt: number;
}

export interface IOfflineIndex {
  version: 1;
  titles: Record<string, IStoredTitle>;
  files: Record<string, IStoredFile>;
  /** Server image path -> local file URI. */
  images: Record<string, string>;
}

const EMPTY: IOfflineIndex = { version: 1, titles: {}, files: {}, images: {} };
const ROOT = new Directory(Paths.document, 'offline');
const IMAGES = new Directory(ROOT, 'images');
const INDEX_FILE = new File(ROOT, 'index.json');

export const titleKey = (kind: TitleKind, id: string) => `${kind === 'movie' ? 'm' : 's'}:${id}`;

let index: IOfflineIndex = EMPTY;
let loaded = false;
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

const persist = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!ROOT.exists) ROOT.create({ intermediates: true, idempotent: true });
      INDEX_FILE.writeSync(JSON.stringify(index));
    } catch {
      /* the next change tries again */
    }
  }, 300);
};

const update = (next: IOfflineIndex) => {
  index = next;
  emit();
  persist();
};

/** Reads the index once; screens render from it after. */
export const offlineLoad = () => {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = (async () => {
      try {
        if (INDEX_FILE.exists) {
          const parsed = JSON.parse(await INDEX_FILE.text()) as IOfflineIndex;
          if (parsed?.version === 1) index = { ...EMPTY, ...parsed };
        }
      } catch {
        index = EMPTY;
      }
      loaded = true;
      emit();
    })();
  }
  return loading;
};

export const offlineLoaded = () => loaded;
export const offlineIndex = () => index;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The index, re-rendering on every change. */
export const useOfflineIndex = () => useSyncExternalStore(subscribe, offlineIndex);

// ---------- images ----------

const hashOf = (text: string) => {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
};

/** Poster, backdrop, stills and cast photos of a title (server paths). */
const imagesOf = (kind: TitleKind, movie?: IMovieCard, show?: ISeriesCard, fileIds: string[] = []) => {
  const wanted = new Set(fileIds);
  const detail = kind === 'movie' ? movie : show;
  const paths: [string, number][] = [];
  if (detail?.posterUrl) paths.push([detail.posterUrl, 440]);
  if (detail?.backdropUrl) paths.push([detail.backdropUrl, 1600]);
  for (const person of (detail?.cast || []).slice(0, 20)) if (person.photoUrl) paths.push([person.photoUrl, 224]);
  for (const season of show?.seasons || []) {
    for (const episode of season.episodes) {
      if (episode.stillUrl && episode.files.some((file) => wanted.has(file.id))) paths.push([episode.stillUrl, 416]);
    }
  }
  return paths;
};

const imagesFetch = async (api: ApiClient, paths: [string, number][]) => {
  const headers = api.token ? { Authorization: `Bearer ${api.token}` } : undefined;
  try {
    if (!IMAGES.exists) IMAGES.create({ intermediates: true, idempotent: true });
  } catch {
    return;
  }
  for (const [path, width] of paths) {
    if (index.images[path]) continue;
    const url = api.imageUrl(path, width);
    if (!url) continue;
    try {
      const file = await File.downloadFileAsync(url, new File(IMAGES, `${hashOf(path)}.img`), { headers, idempotent: true });
      update({ ...index, images: { ...index.images, [path]: file.uri } });
    } catch {
      /* placeholder art instead */
    }
  }
};

/** The local copy of a server image, if a download saved one. */
export const offlineImage = (path: string | null | undefined) => (path ? index.images[path] ?? null : null);

// ---------- writes ----------

/** Saves a title and the files about to download (before Media3 starts, so rows show at once). */
export const offlineAdd = (api: ApiClient, kind: TitleKind, detail: IMovieCard | ISeriesCard, files: IStoredFile[]) => {
  const key = titleKey(kind, detail.id);
  const existing = index.titles[key];
  const movie = kind === 'movie' ? detail as IMovieCard : undefined;
  const show = kind === 'show' ? detail as ISeriesCard : undefined;
  const allFileIds = [...Object.values(index.files).filter((row) => row.titleId === detail.id).map((row) => row.fileId), ...files.map((row) => row.fileId)];
  const images = imagesOf(kind, movie, show, allFileIds);
  const nextFiles = { ...index.files };
  for (const file of files) nextFiles[file.fileId] = { ...nextFiles[file.fileId], ...file };
  update({
    ...index,
    titles: {
      ...index.titles,
      [key]: { kind, id: detail.id, movie, show, images: [...new Set([...(existing?.images || []), ...images.map(([path]) => path)])], savedAt: Date.now() },
    },
    files: nextFiles,
  });
  void imagesFetch(api, images);
};

export const offlineSetPlayback = (fileId: string, playback: IVideoPlayback) => {
  const file = index.files[fileId];
  if (!file) return;
  update({ ...index, files: { ...index.files, [fileId]: { ...file, playback } } });
};

/** A newer copy of a downloaded title from the server (watched marks, resume points). */
export const offlineRefreshDetail = (kind: TitleKind, detail: IMovieCard | ISeriesCard) => {
  const key = titleKey(kind, detail.id);
  const title = index.titles[key];
  if (!title) return;
  if (kind === 'show' && !(detail as ISeriesCard).seasons) return;
  const next = kind === 'movie' ? { ...title, movie: detail as IMovieCard } : { ...title, show: detail as ISeriesCard };
  update({ ...index, titles: { ...index.titles, [key]: next } });
};

const playbackPatch = (playback: IPlayback | undefined, patch: Partial<IPlayback>): IPlayback => ({
  positionSeconds: 0, durationSeconds: 0, watched: false, updatedAt: null, ...playback, ...patch,
});

/** Applies a resume point or watched mark made offline to the stored detail. */
export const offlinePatchPlayback = (itemKind: 'movie' | 'episode', itemId: string, patch: Partial<IPlayback>) => {
  const stamped = { ...patch, updatedAt: new Date().toISOString() };
  let changed = false;
  const titles = { ...index.titles };
  for (const [key, title] of Object.entries(index.titles)) {
    if (itemKind === 'movie' && title.movie?.id === itemId) {
      const watched = patch.watched ?? title.movie.watched;
      titles[key] = { ...title, movie: { ...title.movie, watched, playback: playbackPatch(title.movie.playback, stamped) } };
      changed = true;
    }
    if (itemKind === 'episode' && title.show?.seasons?.some((season) => season.episodes.some((episode) => episode.id === itemId))) {
      titles[key] = {
        ...title,
        show: {
          ...title.show,
          seasons: title.show.seasons.map((season) => ({
            ...season,
            episodes: season.episodes.map((episode) => (episode.id === itemId ? { ...episode, playback: playbackPatch(episode.playback, stamped) } : episode)),
          })),
        },
      };
      changed = true;
    }
  }
  if (changed) update({ ...index, titles });
};

/** Forgets files; a title with none left goes too, with images no other title uses. */
export const offlineRemoveFiles = (fileIds: string[]) => {
  const drop = new Set(fileIds);
  const files = Object.fromEntries(Object.entries(index.files).filter(([id]) => !drop.has(id)));
  const keep = new Set(Object.values(files).map((row) => titleKey(row.titleKind, row.titleId)));
  const titles = Object.fromEntries(Object.entries(index.titles).filter(([key]) => keep.has(key)));
  const usedImages = new Set(Object.values(titles).flatMap((title) => title.images));
  const images: Record<string, string> = {};
  for (const [path, uri] of Object.entries(index.images)) {
    if (usedImages.has(path)) {
      images[path] = uri;
      continue;
    }
    try {
      new File(uri).delete();
    } catch {
      /* already gone */
    }
  }
  update({ ...index, titles, files, images });
};

// ---------- reads ----------

export const storedMovie = (data: IOfflineIndex, id: string) => data.titles[titleKey('movie', id)]?.movie ?? null;
export const storedShow = (data: IOfflineIndex, id: string) => data.titles[titleKey('show', id)]?.show ?? null;

/** The stored playback info, or one built from the stored detail (when fetching it failed). */
export const storedPlayback = (data: IOfflineIndex, fileId: string): IVideoPlayback | null => {
  const entry = data.files[fileId];
  if (!entry) return null;
  if (entry.playback) return entry.playback;
  const url = `/api/stream/${encodeURIComponent(fileId)}`;
  const base = { mode: 'direct' as const, url, startSeconds: 0, audioTracks: [], segments: [] };
  if (entry.titleKind === 'movie') {
    const movie = storedMovie(data, entry.titleId);
    const file = movie?.files?.find((row) => row.id === fileId);
    if (!movie || !file) return null;
    return {
      ...base, duration: file.duration, file, title: movie.title, subtitle: movie.year ? String(movie.year) : null,
      seriesId: null, seasonNumber: null, episodeNumber: null, nextFileId: null, nextTitle: null,
    };
  }
  const show = storedShow(data, entry.titleId);
  const episodes = (show?.seasons || []).filter((season) => season.seasonNumber > 0)
    .flatMap((season) => season.episodes.map((episode) => ({ season, episode })));
  const at = episodes.findIndex(({ episode }) => episode.files.some((row) => row.id === fileId));
  if (!show || at < 0) return null;
  const { season, episode } = episodes[at];
  const file = episode.files.find((row) => row.id === fileId) as IMediaFile;
  const next = episodes.slice(at + 1).find((row) => row.episode.files.length);
  return {
    ...base, duration: file.duration, file, title: show.title,
    subtitle: `S${season.seasonNumber} · E${episode.episodeNumber} — ${episode.title}`,
    seriesId: show.id, seasonNumber: season.seasonNumber, episodeNumber: episode.episodeNumber,
    nextFileId: next?.episode.files[0]?.id ?? null, nextTitle: next?.episode.title ?? null,
  };
};
