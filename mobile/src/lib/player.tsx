import { ApiClient, IAlbumDetail, ITrack } from '@media-ninja/shared';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { AudioEngine, EngineStatus, IEngineProgress, IEngineQueueItem, IEngineState, IEngineTrack } from '@modules/audio-engine';

/**
 * React view of the native player. Playback and the queue live in the native service;
 * this only mirrors its events and sends commands, so nothing here is needed for playback
 * to continue in the background or between tracks.
 */
interface IPlayerState {
  track: IEngineTrack | null;
  isPlaying: boolean;
  /** True while the user wants playback (also during buffering between tracks). */
  playWhenReady: boolean;
  status: EngineStatus;
  index: number;
  queueLength: number;
  error: string | null;
}

interface IPlayerActions {
  playQueue: (items: IEngineQueueItem[], startIndex?: number) => Promise<void>;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (positionMs: number) => void;
}

const EMPTY: IPlayerState = {
  track: null,
  isPlaying: false,
  playWhenReady: false,
  status: 'idle',
  index: 0,
  queueLength: 0,
  error: null,
};

const PlayerStateContext = createContext<(IPlayerState & IPlayerActions) | null>(null);
const ProgressContext = createContext<IEngineProgress>({ positionMs: 0, bufferedMs: 0, durationMs: null });

const fromEngine = (state: IEngineState, error: string | null): IPlayerState => ({
  track: state.track,
  isPlaying: state.isPlaying,
  playWhenReady: state.playWhenReady,
  status: state.status,
  index: state.index,
  queueLength: state.queueLength,
  error,
});

export const PlayerProvider = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<IPlayerState>(EMPTY);
  const [progress, setProgress] = useState<IEngineProgress>({ positionMs: 0, bufferedMs: 0, durationMs: null });

  useEffect(() => {
    const sync = () => {
      AudioEngine.getState()
        .then((next) => {
          setState((prev) => fromEngine(next, prev.error));
          setProgress({ positionMs: next.positionMs, bufferedMs: next.bufferedMs, durationMs: next.durationMs });
        })
        .catch(() => {});
    };
    const subs = [
      AudioEngine.addListener('onState', (next) => {
        setState((prev) => fromEngine(next, next.isPlaying ? null : prev.error));
        setProgress({ positionMs: next.positionMs, bufferedMs: next.bufferedMs, durationMs: next.durationMs });
      }),
      AudioEngine.addListener('onTrack', (next) => {
        setState((prev) => fromEngine(next, prev.error));
        setProgress({ positionMs: next.positionMs, bufferedMs: next.bufferedMs, durationMs: next.durationMs });
      }),
      AudioEngine.addListener('onProgress', setProgress),
      AudioEngine.addListener('onError', (err) => setState((prev) => ({ ...prev, error: err.message }))),
    ];
    // The service may have kept playing while the app was closed or in the background.
    sync();
    const appState = AppState.addEventListener('change', (next) => { if (next === 'active') sync(); });
    return () => {
      subs.forEach((sub) => sub.remove());
      appState.remove();
    };
  }, []);

  const playQueue = useCallback(async (items: IEngineQueueItem[], startIndex = 0) => {
    if (!items.length) return;
    setState((prev) => ({ ...prev, error: null }));
    await AudioEngine.setQueue(items, startIndex, 0, true);
  }, []);

  const toggle = useCallback(() => {
    void (state.playWhenReady ? AudioEngine.pause() : AudioEngine.play()).catch(() => {});
  }, [state.playWhenReady]);

  const next = useCallback(() => { void AudioEngine.next().catch(() => {}); }, []);
  const previous = useCallback(() => { void AudioEngine.previous().catch(() => {}); }, []);
  const seekTo = useCallback((positionMs: number) => {
    setProgress((prev) => ({ ...prev, positionMs }));
    void AudioEngine.seekTo(positionMs).catch(() => {});
  }, []);

  const value = useMemo(
    () => ({ ...state, playQueue, toggle, next, previous, seekTo }),
    [state, playQueue, toggle, next, previous, seekTo],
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

/** Queue entries for an album's playable tracks, in album order. */
export const albumQueue = (api: ApiClient, album: IAlbumDetail): { items: IEngineQueueItem[]; trackIds: string[] } => {
  const artworkUrl = api.imageUrl(album.coverUrl, 640);
  const playable = album.tracks.filter((track: ITrack) => track.files?.length);
  return {
    trackIds: playable.map((track) => track.id),
    items: playable.map((track) => ({
      id: track.id,
      url: api.audioUrl(track.id),
      title: track.title,
      artist: track.artistName || album.artistName,
      album: album.title,
      albumId: album.id,
      artworkUrl,
      durationMs: track.duration ? Math.round(track.duration * 1000) : null,
    })),
  };
};
