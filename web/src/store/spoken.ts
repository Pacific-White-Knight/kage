import { create } from 'zustand';
import { IAudioCollection, IAudioPart } from '../types';
import { useMusic } from './music';

/**
 * The player for Audio libraries (audiobooks, radio, comedy): one collection's parts in order,
 * resuming where you stopped, at a chosen speed, with a sleep timer. Separate from the music
 * player (no queue, shuffle or quality); starting one ends the other.
 */

export type SleepMode = 'off' | 15 | 30 | 60 | 'part';

export const SPEEDS = [0.75, 1, 1.1, 1.25, 1.5, 1.75, 2];

const RATE_KEY = 'mn:spoken-rate';
const rateLoad = () => {
  try {
    const value = Number(window.localStorage.getItem(RATE_KEY));
    return SPEEDS.includes(value) ? value : 1;
  } catch {
    return 1;
  }
};

export type SpokenCollection = Pick<IAudioCollection, 'id' | 'title' | 'author' | 'groupTitle' | 'coverUrl' | 'coverColor'>;

interface ISpokenState {
  collection: SpokenCollection | null;
  parts: IAudioPart[];
  index: number;
  playing: boolean;
  /** Where to start the current part once it has loaded (resume); null once applied. */
  startAt: number | null;
  /** A seek asked for by the UI (seconds); the player applies and clears it. */
  seekTo: number | null;
  position: number;
  duration: number;
  rate: number;
  sleep: SleepMode;
  /** Timed sleep: when to pause (ms since epoch). */
  sleepAt: number | null;
  /** Bumped when progress was saved at a moment pages care about (pause, part end, stop). */
  savedTick: number;
  start: (collection: SpokenCollection, parts: IAudioPart[], index: number, position?: number) => void;
  setPlaying: (playing: boolean) => void;
  seek: (seconds: number) => void;
  skip: (delta: number) => void;
  playIndex: (index: number, position?: number) => void;
  setProgress: (position: number, duration: number) => void;
  consumeStart: () => void;
  consumeSeek: () => void;
  setRate: (rate: number) => void;
  setSleep: (mode: SleepMode) => void;
  bumpSaved: () => void;
  stop: () => void;
}

export const useSpoken = create<ISpokenState>((set, get) => ({
  collection: null,
  parts: [],
  index: 0,
  playing: false,
  startAt: null,
  seekTo: null,
  position: 0,
  duration: 0,
  rate: rateLoad(),
  sleep: 'off',
  sleepAt: null,
  savedTick: 0,

  start: (collection, parts, index, position = 0) => {
    // One player at a time: an audiobook ends the music session (and the music bar).
    const music = useMusic.getState();
    if (music.queue.length && !music.ended) music.endSession();
    set({
      collection,
      parts,
      index: Math.max(0, Math.min(parts.length - 1, index)),
      playing: true,
      startAt: position > 0 ? position : null,
      seekTo: null,
      position: position > 0 ? position : 0,
      duration: parts[index]?.duration || 0,
    });
  },
  setPlaying: (playing) => set({ playing }),
  seek: (seconds) => set({ seekTo: Math.max(0, seconds) }),
  skip: (delta) => {
    const { position, duration } = get();
    const next = Math.max(0, position + delta);
    set({ seekTo: duration > 0 ? Math.min(duration - 1, next) : next });
  },
  playIndex: (index, position = 0) => {
    const { parts } = get();
    if (index < 0 || index >= parts.length) return;
    set({
      index,
      playing: true,
      startAt: position > 0 ? position : null,
      seekTo: null,
      position: position > 0 ? position : 0,
      duration: parts[index]?.duration || 0,
    });
  },
  setProgress: (position, duration) => set({ position, duration }),
  consumeStart: () => set({ startAt: null }),
  consumeSeek: () => set({ seekTo: null }),
  setRate: (rate) => {
    try { window.localStorage.setItem(RATE_KEY, String(rate)); } catch { /* ignore */ }
    set({ rate });
  },
  setSleep: (mode) => set({
    sleep: mode,
    sleepAt: typeof mode === 'number' ? Date.now() + mode * 60_000 : null,
  }),
  bumpSaved: () => set((state) => ({ savedTick: state.savedTick + 1 })),
  stop: () => set({ collection: null, parts: [], index: 0, playing: false, startAt: null, seekTo: null, position: 0, duration: 0, sleep: 'off', sleepAt: null }),
}));

/** The part playing now, if any. */
export const spokenCurrent = (state: Pick<ISpokenState, 'parts' | 'index' | 'collection'>) => (
  state.collection ? state.parts[state.index] || null : null
);
