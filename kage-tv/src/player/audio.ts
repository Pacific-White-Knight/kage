import { create } from 'zustand';
import { api } from '../app/session';

/**
 * Music, podcasts and audiobooks: one <audio> element and a queue. Video pauses it (player);
 * Now playing and the mini player read the store. Spoken parts (audio libraries) save their
 * position so they resume where they stopped, on any device.
 */

export interface IQueueItem {
  /** Track id, or audio library part id. */
  id: string;
  kind: 'track' | 'part';
  title: string;
  artist: string;
  album: string;
  cover: string | null;
  /** Seconds (0 = unknown until loaded). */
  duration: number;
  src: string;
  albumId?: string;
  artistId?: string;
  /** Audio library collection (book, show) of a part. */
  collectionId?: string;
  /** Resume point (seconds) for a spoken part. */
  startAt?: number;
}

interface IAudioState {
  queue: IQueueItem[];
  index: number;
  playing: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: boolean;
  /** "Album", "Playlist", "Audiobook"…: what the queue is. */
  from: string;
  play: (items: IQueueItem[], index?: number, options?: { shuffle?: boolean; from?: string }) => void;
  toggle: () => void;
  pause: () => void;
  next: () => void;
  prev: () => void;
  seekBy: (seconds: number) => void;
  setShuffle: (on: boolean) => void;
  setRepeat: (on: boolean) => void;
  stop: () => void;
}

let el: HTMLAudioElement | null = null;
let lastSaved = 0;

const audio = () => {
  if (el) return el;
  el = new Audio();
  el.preload = 'auto';
  el.addEventListener('timeupdate', () => {
    const s = useAudio.getState();
    useAudio.setState({ position: el!.currentTime, duration: Number.isFinite(el!.duration) ? el!.duration : s.duration });
    const cur = s.queue[s.index];
    if (cur?.kind === 'part' && Math.abs(el!.currentTime - lastSaved) > 15) saveProgress(cur, el!.currentTime, el!.duration);
  });
  el.addEventListener('play', () => useAudio.setState({ playing: true }));
  el.addEventListener('pause', () => useAudio.setState({ playing: false }));
  el.addEventListener('ended', () => {
    const s = useAudio.getState();
    const cur = s.queue[s.index];
    if (cur?.kind === 'part') saveProgress(cur, el!.duration, el!.duration, true);
    if (s.index + 1 < s.queue.length) load(s.index + 1);
    else if (s.repeat && s.queue.length) load(0);
    else useAudio.setState({ playing: false });
  });
  return el;
};

const saveProgress = (item: IQueueItem, position: number, duration: number, watched?: boolean) => {
  lastSaved = position;
  if (!Number.isFinite(duration) || duration <= 0) return;
  void api.progressSave({ itemKind: 'audio', itemId: item.id, positionSeconds: Math.floor(position), durationSeconds: Math.floor(duration), watched }).catch(() => undefined);
};

const load = (index: number, autoplay = true) => {
  const s = useAudio.getState();
  const item = s.queue[index];
  if (!item) return;
  const a = audio();
  a.src = item.src;
  lastSaved = item.startAt || 0;
  if (item.startAt) {
    const start = item.startAt;
    a.addEventListener('loadedmetadata', () => { a.currentTime = start; }, { once: true });
  }
  useAudio.setState({ index, position: item.startAt || 0, duration: item.duration });
  if (autoplay) void a.play().catch(() => useAudio.setState({ playing: false }));
};

const shuffled = <T>(items: T[]) => items.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

export const useAudio = create<IAudioState>((set, get) => ({
  queue: [],
  index: 0,
  playing: false,
  position: 0,
  duration: 0,
  shuffle: false,
  repeat: false,
  from: '',
  play: (items, index = 0, options = {}) => {
    let queue = items;
    let start = index;
    if (options.shuffle) {
      queue = shuffled(items);
      start = 0;
    }
    set({ queue, shuffle: Boolean(options.shuffle), from: options.from ?? '' });
    load(start);
  },
  toggle: () => {
    const a = audio();
    if (!get().queue.length) return;
    if (a.paused) void a.play().catch(() => undefined);
    else a.pause();
  },
  pause: () => { el?.pause(); },
  next: () => {
    const s = get();
    if (s.index + 1 < s.queue.length) load(s.index + 1);
    else if (s.repeat && s.queue.length) load(0);
  },
  prev: () => {
    const s = get();
    if (el && el.currentTime > 3) {
      el.currentTime = 0;
      return;
    }
    load(Math.max(0, s.index - 1));
  },
  seekBy: (seconds) => {
    if (!el) return;
    el.currentTime = Math.max(0, Math.min((el.duration || 0) - 1, el.currentTime + seconds));
  },
  setShuffle: (on) => {
    const s = get();
    const cur = s.queue[s.index];
    if (!cur) return set({ shuffle: on });
    // Keep the playing item; shuffle (or restore order of) the rest after it.
    const rest = s.queue.filter((_, i) => i !== s.index);
    set({ shuffle: on, queue: [cur, ...(on ? shuffled(rest) : rest)], index: 0 });
  },
  setRepeat: (on) => set({ repeat: on }),
  stop: () => {
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    set({ queue: [], index: 0, playing: false, position: 0 });
  },
}));

export const currentItem = () => {
  const s = useAudio.getState();
  return s.queue[s.index] ?? null;
};
