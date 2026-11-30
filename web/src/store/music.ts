import { create } from 'zustand';
import { getJson, putJson } from '../api';
import { IAlbumCard, ITrack, ITrackRating } from '../types';

export type AudioQuality = 'original' | 320 | 128;
export type RepeatMode = 'off' | 'all' | 'one';

export interface IQueueItem {
  track: ITrack;
  album: IAlbumCard;
}

interface IMusicState {
  queue: IQueueItem[];
  index: number;
  playing: boolean;
  quality: AudioQuality;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted: boolean;
  expanded: boolean;
  queueOpen: boolean;
  barClosed: boolean;
  ended: boolean;
  liked: Record<string, boolean>;
  rated: Record<string, number>;
  position: number;
  duration: number;
  seekTo: number | null;
  toast: string | null;
  playAlbum: (album: IAlbumCard, startIndex?: number, shuffle?: boolean) => void;
  playItems: (items: IQueueItem[], startIndex?: number, shuffle?: boolean) => void;
  playQueueAt: (index: number) => void;
  queueNext: (items: IQueueItem[]) => void;
  queueAppend: (items: IQueueItem[]) => void;
  clearUpNext: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  setPlaying: (playing: boolean) => void;
  setQuality: (quality: AudioQuality) => void;
  setShuffle: (shuffle: boolean) => void;
  cycleRepeat: () => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setExpanded: (expanded: boolean) => void;
  setQueueOpen: (open: boolean) => void;
  hideBar: () => void;
  toggleBar: () => void;
  endSession: () => void;
  toggleLike: (trackId: string) => void;
  hydrateLikes: () => Promise<void>;
  setLikedIds: (ids: string[]) => void;
  setStars: (trackId: string, stars: number) => void;
  hydrateRatings: () => Promise<void>;
  setProgress: (position: number, duration: number) => void;
  seek: (position: number) => void;
  consumeSeek: () => void;
  flash: (text: string) => void;
  current: () => IQueueItem | null;
}

const qualityKey = 'mn-audio-quality';
const volumeKey = 'mn-audio-volume';
const likedKey = 'mn-liked-tracks';
const ratedKey = 'mn-rated-tracks';

const qualityLoad = (): AudioQuality => {
  const raw = localStorage.getItem(qualityKey);
  if (raw === '128') return 128;
  if (raw === '320' || raw === '256' || raw === '192') return 320;
  return 'original';
};

const volumeLoad = () => {
  // Nothing saved yet is the default, not 0 (Number(null) is 0: a fresh browser started muted).
  const saved = localStorage.getItem(volumeKey);
  const raw = saved === null || saved.trim() === '' ? NaN : Number(saved);
  return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.7;
};

const likedLoad = (): Record<string, boolean> => {
  try {
    const raw = JSON.parse(localStorage.getItem(likedKey) || '{}') as Record<string, boolean>;
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
};

const ratedLoad = (): Record<string, number> => {
  try {
    const raw = JSON.parse(localStorage.getItem(ratedKey) || '{}') as Record<string, number>;
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw).filter(([, stars]) => stars >= 1 && stars <= 5));
  } catch {
    return {};
  }
};

const shuffleRest = <T>(first: T, rest: T[]) => {
  const copy = [...rest];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return [first, ...copy];
};

const itemsFromAlbum = (album: IAlbumCard, startIndex: number, shuffle: boolean): { queue: IQueueItem[]; index: number } => {
  const tracks = album.tracks || [];
  const queued = tracks.map((track) => ({ track, album }));
  if (!queued.length) return { queue: [], index: 0 };
  const at = Math.max(0, Math.min(startIndex, queued.length - 1));
  if (!shuffle) return { queue: queued, index: at };
  const [first, ...rest] = [queued[at], ...queued.filter((_, i) => i !== at)];
  return { queue: shuffleRest(first, rest), index: 0 };
};

let toastTimer = 0;

export const useMusic = create<IMusicState>((set, get) => ({
  queue: [],
  index: 0,
  playing: false,
  quality: qualityLoad(),
  shuffle: false,
  repeat: 'off',
  volume: volumeLoad(),
  muted: false,
  expanded: false,
  queueOpen: false,
  barClosed: false,
  ended: false,
  liked: likedLoad(),
  rated: ratedLoad(),
  position: 0,
  duration: 0,
  seekTo: null,
  toast: null,
  playAlbum: (album, startIndex = 0, shuffle = get().shuffle) => {
    const next = itemsFromAlbum(album, startIndex, shuffle);
    if (!next.queue.length) return;
    set({
      queue: next.queue,
      index: next.index,
      playing: true,
      shuffle,
      position: 0,
      seekTo: 0,
      barClosed: false,
      ended: false,
    });
  },
  playItems: (items, startIndex = 0, shuffle = false) => {
    if (!items.length) return;
    const at = Math.max(0, Math.min(startIndex, items.length - 1));
    const queue = shuffle ? shuffleRest(items[at], items.filter((_, index) => index !== at)) : items;
    set({
      queue,
      index: shuffle ? 0 : at,
      playing: true,
      shuffle,
      position: 0,
      seekTo: 0,
      barClosed: false,
      ended: false,
    });
  },
  playQueueAt: (index) => {
    const { queue } = get();
    if (index < 0 || index >= queue.length) return;
    set({ index, playing: true, position: 0, seekTo: 0, barClosed: false, ended: false });
  },
  queueNext: (items) => {
    if (!items.length) return;
    const { queue, index } = get();
    const next = [...queue];
    next.splice(index + 1, 0, ...items);
    set({ queue: next });
  },
  queueAppend: (items) => {
    if (!items.length) return;
    set({ queue: [...get().queue, ...items] });
  },
  clearUpNext: () => {
    const { queue, index } = get();
    set({ queue: queue.slice(0, index + 1) });
  },
  next: (auto = false) => {
    const { queue, index, repeat } = get();
    if (auto && repeat === 'one') {
      set({ position: 0, seekTo: 0, playing: true });
      return;
    }
    if (index + 1 < queue.length) {
      set({ index: index + 1, playing: true, position: 0, seekTo: 0 });
      return;
    }
    if (repeat === 'all' && queue.length) {
      set({ index: 0, playing: true, position: 0, seekTo: 0 });
      return;
    }
    set({ playing: false, position: 0, seekTo: 0 });
  },
  prev: () => {
    const { index, position } = get();
    if (position > 3 || index === 0) {
      set({ position: 0, seekTo: 0 });
      return;
    }
    set({ index: index - 1, playing: true, position: 0, seekTo: 0 });
  },
  setPlaying: (playing) => set({ playing }),
  setQuality: (quality) => {
    localStorage.setItem(qualityKey, String(quality));
    set({ quality });
  },
  setShuffle: (shuffle) => set({ shuffle }),
  cycleRepeat: () => {
    const next = { off: 'all', all: 'one', one: 'off' } as const;
    set({ repeat: next[get().repeat] });
  },
  setVolume: (volume) => {
    const next = Math.min(1, Math.max(0, volume));
    localStorage.setItem(volumeKey, String(next));
    set({ volume: next, muted: next === 0 ? true : false });
  },
  setMuted: (muted) => set({ muted }),
  setExpanded: (expanded) => set({ expanded, queueOpen: expanded ? false : get().queueOpen }),
  setQueueOpen: (queueOpen) => set({ queueOpen, expanded: queueOpen ? false : get().expanded }),
  hideBar: () => set({ barClosed: true, queueOpen: false, expanded: false }),
  toggleBar: () => {
    const { barClosed } = get();
    set({ barClosed: !barClosed, queueOpen: false, expanded: false });
  },
  endSession: () => set({
    ended: true,
    playing: false,
    barClosed: true,
    queueOpen: false,
    expanded: false,
    position: 0,
    seekTo: 0,
  }),
  toggleLike: (trackId) => {
    const on = !get().liked[trackId];
    const liked = { ...get().liked, [trackId]: on };
    localStorage.setItem(likedKey, JSON.stringify(liked));
    set({ liked });
    void putJson(`/api/music/likes/${encodeURIComponent(trackId)}`, { liked: on }).catch(() => undefined);
  },
  hydrateLikes: async () => {
    try {
      const server = await getJson<{ trackIds: string[] }>('/api/music/likes');
      const localIds = Object.keys(get().liked).filter((id) => get().liked[id]);
      if (!server.trackIds.length && localIds.length) {
        await Promise.all(localIds.map((id) => putJson(`/api/music/likes/${encodeURIComponent(id)}`, { liked: true }).catch(() => undefined)));
        return;
      }
      const liked = Object.fromEntries(server.trackIds.map((id) => [id, true]));
      localStorage.setItem(likedKey, JSON.stringify(liked));
      set({ liked });
    } catch {
      /* keep local likes */
    }
  },
  setLikedIds: (ids) => {
    const liked = Object.fromEntries(ids.map((id) => [id, true]));
    localStorage.setItem(likedKey, JSON.stringify(liked));
    set({ liked });
  },
  setStars: (trackId, stars) => {
    const next = stars >= 1 && stars <= 5 ? stars : 0;
    const rated = { ...get().rated };
    if (next) rated[trackId] = next;
    else delete rated[trackId];
    localStorage.setItem(ratedKey, JSON.stringify(rated));
    set({ rated });
    void putJson(`/api/music/ratings/${encodeURIComponent(trackId)}`, { stars: next }).catch(() => undefined);
  },
  hydrateRatings: async () => {
    try {
      const server = await getJson<{ ratings: ITrackRating[] }>('/api/music/ratings');
      const rated = Object.fromEntries(
        (server.ratings || [])
          .filter((row) => row.stars >= 1 && row.stars <= 5)
          .map((row) => [row.trackId, row.stars]),
      );
      localStorage.setItem(ratedKey, JSON.stringify(rated));
      set({ rated });
    } catch {
      /* keep local ratings */
    }
  },
  setProgress: (position, duration) => set({
    position: Number.isFinite(position) ? Math.max(0, position) : get().position,
    duration: Number.isFinite(duration) && duration > 0 ? duration : get().duration,
  }),
  seek: (position) => {
    const next = Number.isFinite(position) ? Math.max(0, position) : 0;
    set({ position: next, seekTo: next });
  },
  consumeSeek: () => set({ seekTo: null }),
  flash: (text) => {
    window.clearTimeout(toastTimer);
    set({ toast: text });
    toastTimer = window.setTimeout(() => set({ toast: null }), 1600);
  },
  current: () => {
    const { queue, index } = get();
    return queue[index] || null;
  },
}));
