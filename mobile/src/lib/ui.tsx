import { IAlbumCard, IMusicArtist, IMusicPlaylist, IMusicTrack } from '@media-ninja/shared';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/** What a ⋮ action sheet is about. */
export type ActionTarget =
  | { kind: 'track'; track: IMusicTrack; fromNowPlaying?: boolean }
  | { kind: 'album'; album: IAlbumCard }
  | { kind: 'artist'; artist: Pick<IMusicArtist, 'id' | 'name' | 'genre'> }
  | { kind: 'playlist'; playlist: IMusicPlaylist };

export type Sheet = { kind: 'queue' } | { kind: 'settings' } | { kind: 'actions'; target: ActionTarget };

export type TabKey = 'home' | 'library' | 'search' | 'downloads';
export type NowPlayingMode = 'art' | 'lyrics' | 'viz';

interface IUiContext {
  toast: string | null;
  flash: (text: string) => void;
  sheet: Sheet | null;
  openSheet: (sheet: Sheet) => void;
  closeSheet: () => void;
  nowPlaying: boolean;
  setNowPlaying: (open: boolean) => void;
  mode: NowPlayingMode;
  setMode: (mode: NowPlayingMode) => void;
  /** The tab whose root is at the bottom of the navigation stack. */
  tab: TabKey;
  setTab: (tab: TabKey) => void;
}

const UiContext = createContext<IUiContext | null>(null);

const TOAST_MS = 1800;

export const UiProvider = ({ children }: { children: ReactNode }) => {
  const [toast, setToast] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [nowPlaying, setNowPlaying] = useState(false);
  const [mode, setMode] = useState<NowPlayingMode>('art');
  const [tab, setTab] = useState<TabKey>('home');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(text);
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const openSheet = useCallback((next: Sheet) => setSheet(next), []);
  const closeSheet = useCallback(() => setSheet(null), []);

  const value = useMemo(() => ({
    toast, flash, sheet, openSheet, closeSheet, nowPlaying, setNowPlaying, mode, setMode, tab, setTab,
  }), [toast, flash, sheet, openSheet, closeSheet, nowPlaying, mode, tab]);

  return <UiContext.Provider value={value}>{children}</UiContext.Provider>;
};

export const useUi = () => {
  const value = useContext(UiContext);
  if (!value) throw new Error('useUi must be used inside UiProvider');
  return value;
};

/** Messages for designed features whose backend comes in a later phase. */
export const SOON = {
  moods: 'Mood radios are coming soon',
  mixes: 'Mixes are coming soon',
  radio: 'Radio is coming soon',
  download: 'Downloads are coming soon',
  offline: 'Offline mode comes with downloads',
  lyrics: 'Lyrics are coming soon',
  crossfade: 'Crossfade is coming soon',
  leveling: 'Loudness leveling is coming soon',
  eq: 'The equalizer is coming soon',
  similar: 'Similar music is coming soon',
  reorder: 'Drag to reorder is coming soon',
} as const;
