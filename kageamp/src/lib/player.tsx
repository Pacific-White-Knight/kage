import { IMusicAlbumDetail, IMusicTrack } from '@media-ninja/shared';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { useLibrary } from '@/lib/data';

import {
  AudioEngine, EngineRepeat, EngineStatus, IEngineProgress, IEngineQueueItem, IEngineState, IEngineTrack,
} from '@modules/audio-engine';

/**
 * React view of the native player. Playback and the queue live in the native service; this only
 * mirrors its events and sends commands, so nothing here is needed for playback to continue in
 * the background, between tracks or from Android Auto.
 */

export type SourceNav = { type: 'album' | 'artist' | 'playlist' | 'audio'; id: string } | { type: 'downloads' };

/** "Playing from …" (stored with the queue in the engine, so it survives restarts). */
export interface IPlaySource {
  kind: string;
  name: string;
  nav: SourceNav | null;
}

interface IPlayerState {
  track: IEngineTrack | null;
  isPlaying: boolean;
  /** True while the user wants playback (also during buffering between tracks). */
  playWhenReady: boolean;
  status: EngineStatus;
  index: number;
  queueLength: number;
  shuffle: boolean;
  repeat: EngineRepeat;
  source: IPlaySource | null;
  error: string | null;
  /** The mini player was swiped away (playback stopped, Undo pending). */
  dismissed: boolean;
  /** Sleep timer: when it pauses (epoch ms), or null. */
  sleepAt: number | null;
  /** Sleep timer set to the end of the current part. */
  sleepEndOfPart: boolean;
  /** Playback speed now (the audiobook speed while an Audio library part plays). */
  speed: number;
}

interface IPlayOptions {
  shuffle?: boolean;
  /** Start paused (e.g. switching to downloads when the server goes away). */
  paused?: boolean;
  /** Where to start in the first item (resuming an audiobook part). */
  positionMs?: number;
}

interface IPlayerActions {
  /**
   * Replaces the queue. startIndex -1 with shuffle starts on a random track. Offline, items
   * without `downloaded: true` are dropped (resolves false when nothing is left).
   */
  playTracks: (items: IEngineQueueItem[], startIndex: number, source: IPlaySource | null, options?: IPlayOptions) => Promise<boolean>;
  insertNext: (items: IEngineQueueItem[]) => Promise<void>;
  addToQueue: (items: IEngineQueueItem[]) => Promise<void>;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (positionMs: number) => void;
  skipToIndex: (index: number) => void;
  removeAt: (index: number) => void;
  clearUpcoming: () => void;
  setShuffle: (on: boolean) => void;
  cycleRepeat: () => void;
  setDismissed: (on: boolean) => void;
  /** minutes > 0: pause after that long; -1: at the end of this part; 0: off. */
  setSleep: (minutes: number) => void;
  /** Audiobook / radio speed (music always plays at 1×). */
  setAudioSpeed: (speed: number) => void;
}

const EMPTY: IPlayerState = {
  track: null,
  isPlaying: false,
  playWhenReady: false,
  status: 'idle',
  index: 0,
  queueLength: 0,
  shuffle: false,
  repeat: 'off',
  source: null,
  error: null,
  dismissed: false,
  sleepAt: null,
  sleepEndOfPart: false,
  speed: 1,
};

const PlayerStateContext = createContext<(IPlayerState & IPlayerActions) | null>(null);
const ProgressContext = createContext<IEngineProgress>({ positionMs: 0, bufferedMs: 0, durationMs: null });

const sourceParse = (raw: string | null): IPlaySource | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as IPlaySource;
    return parsed && typeof parsed.name === 'string' ? parsed : null;
  } catch {
    return null;
  }
};

const fromEngine = (state: IEngineState, error: string | null, dismissed: boolean): IPlayerState => ({
  track: state.track,
  isPlaying: state.isPlaying,
  playWhenReady: state.playWhenReady,
  status: state.status,
  index: state.index,
  queueLength: state.queueLength,
  shuffle: state.shuffle,
  repeat: state.repeat,
  source: sourceParse(state.source),
  error,
  // Playing again (from anywhere) or an empty queue ends a dismissal.
  dismissed: dismissed && !state.isPlaying && !!state.track,
  sleepAt: state.sleepAt ?? null,
  sleepEndOfPart: !!state.sleepEndOfPart,
  speed: state.speed ?? 1,
});

const quiet = (promise: Promise<unknown>) => { void promise.catch(() => {}); };

export const PlayerProvider = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<IPlayerState>(EMPTY);
  const [progress, setProgress] = useState<IEngineProgress>({ positionMs: 0, bufferedMs: 0, durationMs: null });
  const { offline } = useLibrary();

  useEffect(() => {
    const apply = (next: IEngineState, keepError: boolean) => {
      setState((prev) => fromEngine(next, keepError ? prev.error : null, prev.dismissed));
      setProgress({ positionMs: next.positionMs, bufferedMs: next.bufferedMs, durationMs: next.durationMs });
    };
    const sync = () => { AudioEngine.getState().then((next) => apply(next, true)).catch(() => {}); };
    const subs = [
      AudioEngine.addListener('onState', (next) => apply(next, !next.isPlaying)),
      AudioEngine.addListener('onTrack', (next) => apply(next, true)),
      AudioEngine.addListener('onProgress', setProgress),
      AudioEngine.addListener('onError', (err) => setState((prev) => ({ ...prev, error: err.message }))),
    ];
    // The service may have kept playing (or restored the last queue) while the app was closed.
    sync();
    const appState = AppState.addEventListener('change', (next) => { if (next === 'active') sync(); });
    return () => {
      subs.forEach((sub) => sub.remove());
      appState.remove();
    };
  }, []);

  const playTracks = useCallback(async (items: IEngineQueueItem[], startIndex: number, source: IPlaySource | null, options?: IPlayOptions) => {
    let queue = items;
    let start = startIndex;
    if (offline) {
      const first = items[startIndex];
      queue = items.filter((item) => item.downloaded);
      start = first && first.downloaded ? queue.indexOf(first) : (startIndex < 0 ? -1 : 0);
    }
    if (!queue.length) return false;
    setState((prev) => ({ ...prev, error: null, source, dismissed: false }));
    // The resume position belongs to the item asked for (offline filtering can move its index).
    const position = start >= 0 && queue[start] === items[startIndex] ? Math.max(0, options?.positionMs ?? 0) : 0;
    await AudioEngine.setQueue(queue, start, position, !options?.paused, options?.shuffle ?? false, source ? JSON.stringify(source) : null);
    return true;
  }, [offline]);

  const insertNext = useCallback((items: IEngineQueueItem[]) => AudioEngine.insertNext(items), []);
  const addToQueue = useCallback((items: IEngineQueueItem[]) => AudioEngine.addToQueue(items), []);

  const toggle = useCallback(() => {
    quiet(state.playWhenReady ? AudioEngine.pause() : AudioEngine.play());
  }, [state.playWhenReady]);

  const next = useCallback(() => quiet(AudioEngine.next()), []);
  const previous = useCallback(() => quiet(AudioEngine.previous()), []);
  const seekTo = useCallback((positionMs: number) => {
    setProgress((prev) => ({ ...prev, positionMs }));
    quiet(AudioEngine.seekTo(positionMs));
  }, []);
  const skipToIndex = useCallback((index: number) => quiet(AudioEngine.skipToIndex(index)), []);
  const removeAt = useCallback((index: number) => quiet(AudioEngine.removeAt(index)), []);
  const clearUpcoming = useCallback(() => quiet(AudioEngine.clearUpcoming()), []);
  const setShuffle = useCallback((on: boolean) => {
    setState((prev) => ({ ...prev, shuffle: on }));
    quiet(AudioEngine.setShuffle(on));
  }, []);
  const cycleRepeat = useCallback(() => {
    const order: EngineRepeat[] = ['off', 'all', 'one'];
    const nextMode = order[(order.indexOf(state.repeat) + 1) % order.length];
    setState((prev) => ({ ...prev, repeat: nextMode }));
    quiet(AudioEngine.setRepeat(nextMode));
  }, [state.repeat]);

  const setDismissed = useCallback((on: boolean) => setState((prev) => ({ ...prev, dismissed: on })), []);
  const setSleep = useCallback((minutes: number) => {
    setState((prev) => ({ ...prev, sleepAt: minutes > 0 ? Date.now() + minutes * 60_000 : null, sleepEndOfPart: minutes === -1 }));
    quiet(AudioEngine.setSleepTimer(minutes));
  }, []);
  const setAudioSpeed = useCallback((speed: number) => {
    setState((prev) => (prev.track?.kind === 'audio' ? { ...prev, speed } : prev));
    quiet(AudioEngine.setAudioSpeed(speed));
  }, []);

  const value = useMemo(
    () => ({
      ...state, setDismissed, setSleep, setAudioSpeed, playTracks, insertNext, addToQueue, toggle, next, previous, seekTo, skipToIndex, removeAt, clearUpcoming, setShuffle, cycleRepeat,
    }),
    [state, setDismissed, setSleep, setAudioSpeed, playTracks, insertNext, addToQueue, toggle, next, previous, seekTo, skipToIndex, removeAt, clearUpcoming, setShuffle, cycleRepeat],
  );

  return (
    <PlayerStateContext.Provider value={value}>
      <ProgressContext.Provider value={progress}>{children}</ProgressContext.Provider>
    </PlayerStateContext.Provider>
  );
};

export const usePlayer = () => {
  const value = useContext(PlayerStateContext);
  if (!value) throw new Error('usePlayer must be used inside PlayerProvider');
  return value;
};

/** Position updates (about once a second while playing); kept separate so only progress UIs re-render. */
export const useProgress = () => useContext(ProgressContext);

// ---------- queue item builders ----------

export const trackItem = (track: IMusicTrack): IEngineQueueItem => ({
  id: track.id,
  title: track.title,
  artist: track.artistName,
  album: track.albumTitle,
  albumId: track.albumId,
  artistId: track.artistId,
  coverPath: track.coverUrl,
  durationMs: track.duration ? Math.round(track.duration * 1000) : null,
  downloaded: track.downloaded,
  loudness: track.loudness ?? null,
  peak: track.peak ?? null,
});

/** An album's tracks, in album order. */
export const albumItems = (album: IMusicAlbumDetail): IEngineQueueItem[] => album.tracks.map(trackItem);
