import { IAlbumDetail, IMusicTrack, ITrack } from '@media-ninja/shared';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import {
  AudioEngine, EngineRepeat, EngineStatus, IEngineProgress, IEngineQueueItem, IEngineState, IEngineTrack,
} from '@modules/audio-engine';

/**
 * React view of the native player. Playback and the queue live in the native service; this only
 * mirrors its events and sends commands, so nothing here is needed for playback to continue in
 * the background, between tracks or from Android Auto.
 */

export type SourceNav = { type: 'album' | 'artist' | 'playlist'; id: string } | { type: 'downloads' };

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
}

interface IPlayOptions {
  shuffle?: boolean;
}

interface IPlayerActions {
  /** Replaces the queue. startIndex -1 with shuffle starts on a random track. */
  playTracks: (items: IEngineQueueItem[], startIndex: number, source: IPlaySource | null, options?: IPlayOptions) => Promise<void>;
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

const fromEngine = (state: IEngineState, error: string | null): IPlayerState => ({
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
});

const quiet = (promise: Promise<unknown>) => { void promise.catch(() => {}); };

export const PlayerProvider = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<IPlayerState>(EMPTY);
  const [progress, setProgress] = useState<IEngineProgress>({ positionMs: 0, bufferedMs: 0, durationMs: null });

  useEffect(() => {
    const apply = (next: IEngineState, keepError: boolean) => {
      setState((prev) => fromEngine(next, keepError ? prev.error : null));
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
    if (!items.length) return;
    setState((prev) => ({ ...prev, error: null, source }));
    await AudioEngine.setQueue(items, startIndex, 0, true, options?.shuffle ?? false, source ? JSON.stringify(source) : null);
  }, []);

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

  const value = useMemo(
    () => ({
      ...state, playTracks, insertNext, addToQueue, toggle, next, previous, seekTo, skipToIndex, removeAt, clearUpcoming, setShuffle, cycleRepeat,
    }),
    [state, playTracks, insertNext, addToQueue, toggle, next, previous, seekTo, skipToIndex, removeAt, clearUpcoming, setShuffle, cycleRepeat],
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
});

/** An album's playable tracks, in album order. */
export const albumItems = (album: IAlbumDetail): IEngineQueueItem[] => album.tracks
  .filter((track: ITrack) => track.files?.length)
  .map((track) => ({
    id: track.id,
    title: track.title,
    artist: track.artistName || album.artistName,
    album: album.title,
    albumId: album.id,
    artistId: track.artistId || album.artistId || null,
    // A song's own embedded art when it has one (the server falls back to the album cover).
    coverPath: track.coverUrl || album.coverUrl,
    durationMs: track.duration ? Math.round(track.duration * 1000) : null,
  }));

/** IAlbumDetail track → IMusicTrack shape (for rows and action sheets). */
export const albumTrackAsMusic = (album: IAlbumDetail, track: ITrack): IMusicTrack => ({
  id: track.id,
  title: track.title,
  duration: track.duration,
  trackNumber: track.trackNumber,
  discNumber: track.discNumber,
  genre: track.genre ?? null,
  albumId: album.id,
  albumTitle: album.title,
  artistId: track.artistId || album.artistId || '',
  artistName: track.artistName || album.artistName,
  coverUrl: track.coverUrl || album.coverUrl,
  coverColor: track.coverColor ?? album.coverColor ?? null,
});
