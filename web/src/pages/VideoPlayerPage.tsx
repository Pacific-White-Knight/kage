import { PointerEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVideoDock } from '../store/video-dock';
import { getJson, putJson } from '../api';
import { NinjaEqLoader } from '../components/NinjaEqLoader';
import { PlayerSwitch } from '../components/PlayerSwitch';
import { WindowControls } from '../components/WindowControls';
import { IPostPlayRow, PostPlayScreen } from '../components/PostPlayScreen';
import {
  audioLabel, audioTrackLabel, audioTrackSub, codecLabel, hdrLabel, posterTone, preferredFileId,
  qualityFromHeight, qualityMeta, runtimeLabel, timeLabel,
} from '../lib/format';
import { IEpisode, IMediaFile, IMovieCard, ISeriesCard } from '../types';
import { artSized } from '../lib/art';
import { IEngineHandlers, IPlaybackSession, IPlayerEngine, ISubtitleTrack } from '../player/engine';
import { createHtmlEngine, remoteProfile } from '../player/htmlEngine';
import { createNativeEngine, nativePlayerAvailable } from '../player/nativeEngine';

type Panel = 'tracks' | 'settings' | 'episodes' | null;

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SPEED_LABELS = ['0.5×', '0.75×', 'Normal', '1.25×', '1.5×', '2×'];
const QUALITY_LADDER = [
  { id: 'original', label: 'Original', height: 0, sub: '' },
  { id: '1080', label: '1080p', height: 1080, sub: '8 Mbps' },
  { id: '720', label: '720p', height: 720, sub: '4 Mbps' },
  { id: '480', label: '480p', height: 480, sub: '1.5 Mbps' },
];

const qualityFallback = (file?: IMediaFile | null) => {
  const height = file?.height || 0;
  const source = qualityFromHeight(height) || 'source';
  return QUALITY_LADDER
    .filter((row) => !row.height || !height || row.height <= height + 16)
    .map((row) => ({
      id: row.id,
      label: row.label,
      sub: row.id === 'original' ? `${source} · direct play` : row.sub,
    }));
};

const titleFromFile = (file: IMediaFile) => file.basename.replace(/\.[^.]+$/, '');

/** Quality / HDR pills on the player's details line (Video Player design). */
// Pop-up menus above the bottom bar (tracks, settings). z-[70] puts them over the floating window
// buttons (z-[60]); mn-no-drag keeps a tall menu clickable where it covers the title-bar drag
// strip; the max height (the menu's bottom sits ~84px up) keeps a long list inside the window.
const PLAYER_MENU = 'mn-no-drag absolute bottom-[60px] right-0 z-[70] max-h-[calc(100dvh-92px)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-[#141417f2] shadow-[0_20px_50px_#000000b3] backdrop-blur-md';
const PLAYER_PILL ='rounded-[5px] border border-white/25 bg-black/20 px-2 font-mono text-xs font-medium leading-[22px] text-[#F2F0EB]';

const AP_EP_KEY = 'mn-autoplay-episode';
const AP_SUGGEST_KEY = 'mn-autoplay-suggestions';
const COUNT_S = 10;
const CREDITS_FALLBACK = 25;
/** Skip intro lands this far past the intro's end, so it's clearly over (about 6 frames). */
const SKIP_PAST_END = 0.25;
const SKIP_HIDE_BEFORE_END = 0.5;

const flagLoad = (key: string, fallback: boolean) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch { /* ignore */ }
  return fallback;
};

const flagSave = (key: string, value: boolean) => {
  try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* ignore */ }
};

const episodeMinutes = (episode?: IEpisode | null) => {
  const duration = episode?.files[0]?.duration;
  return duration ? Math.max(1, Math.round(duration / 60)) : null;
};

const episodeFileId = (episode?: IEpisode | null) => preferredFileId(episode?.files) || episode?.files[0]?.id || '';

const ratioAt = (event: PointerEvent<HTMLElement>, el: HTMLElement | null) => {
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
};

const ratioY = (event: PointerEvent<HTMLElement>, el: HTMLElement | null) => {
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  return Math.min(1, Math.max(0, (rect.bottom - event.clientY) / rect.height));
};

const IconBtn = ({
  title,
  onClick,
  active,
  wide,
  disabled,
  menu,
  children,
}: {
  title: string;
  onClick: () => void;
  active?: boolean;
  wide?: boolean;
  disabled?: boolean;
  // Opens a pop-up menu: a press on it is not an "outside" press that closes the menu.
  menu?: boolean;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    data-player-menu={menu ? '' : undefined}
    onClick={(event) => { event.stopPropagation(); onClick(); }}
    className={`flex items-center justify-center rounded-full text-[#F2F0EB] hover:bg-white/[0.12] disabled:hover:bg-transparent ${wide ? 'h-11 gap-2 pl-2.5 pr-3.5 text-sm font-medium' : 'h-11 w-11'} ${active ? 'bg-white/[0.12]' : ''}`}
  >
    {children}
  </button>
);

/** The dock (mini player): bottom-left, 16:9. */
const DOCK_W = 384;
const DOCK_H = 216;
const DOCK_GAP = 24;

/**
 * The video player. Drawn by the app shell (Layout) while a video is open (store/video-dock):
 * full screen on /play/:fileId, or minimised to the dock at the bottom left while the user looks
 * at the title's page (cast, episodes…); it keeps playing, as in Plex.
 */
export const VideoPlayerPage = ({ fileId, startSeconds, mini }: { fileId: string; startSeconds: number; mini: boolean }) => {
  const navigate = useNavigate();
  // The engine is picked once: mpv in the desktop app, else a <video> element. Its callbacks go
  // through handlersRef so they always see this render's state.
  const handlersRef = useRef<IEngineHandlers | null>(null);
  const [engine] = useState<IPlayerEngine>(() => {
    const handlers: IEngineHandlers = {
      onReady: () => handlersRef.current?.onReady(),
      onError: (message) => handlersRef.current?.onError(message),
      onPlayState: (isPaused) => handlersRef.current?.onPlayState(isPaused),
      onStall: (stalledNow) => handlersRef.current?.onStall(stalledNow),
      onTime: (local, readyLocal) => handlersRef.current?.onTime(local, readyLocal),
      onEnded: () => handlersRef.current?.onEnded(),
      onVolume: (value, isMuted) => handlersRef.current?.onVolume(value, isMuted),
      onSubtitles: (tracks, selected) => handlersRef.current?.onSubtitles(tracks, selected),
      onDisplay: (state) => handlersRef.current?.onDisplay(state),
      isWaiting: () => handlersRef.current?.isWaiting() ?? true,
    };
    return nativePlayerAvailable() ? createNativeEngine(handlers) : createHtmlEngine(handlers);
  });
  useEffect(() => {
    engine.start();
    return () => engine.destroy();
  }, [engine]);
  const freezeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const volRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef(0);
  /** Where a seek outside the stream wanted to go; the restarted stream may start earlier. */
  const seekTargetRef = useRef<number | null>(null);
  const hideTimer = useRef<number>(0);
  const volTimer = useRef<number>(0);
  const lastSaved = useRef(0);
  const waitingRef = useRef(true);
  const mutedRef = useRef(false);
  const urlStart = Math.max(0, startSeconds || 0);
  const [seekStart, setSeekStart] = useState(urlStart);
  const currentRef = useRef(0);
  const [info, setInfo] = useState<IPlaybackSession | null>(null);
  const [series, setSeries] = useState<ISeriesCard | null>(null);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(true);
  const [stalled, setStalled] = useState(false);
  const [hasFreeze, setHasFreeze] = useState(false);
  const freezeCapture = () => {
    const canvas = freezeCanvasRef.current;
    if (canvas && engine.freezeFrame(canvas)) setHasFreeze(true);
  };
  const waitingSet = (on: boolean) => {
    if (on) freezeCapture();
    waitingRef.current = on;
    setWaiting(on);
    if (on) setStalled(false);
    else setHasFreeze(false);
  };
  const [paused, setPaused] = useState(true);
  const [current, setCurrent] = useState(0);
  const [readyEnd, setReadyEnd] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  mutedRef.current = muted;
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeOn, setChromeOn] = useState(true);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [volOpen, setVolOpen] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [qualityId, setQualityId] = useState(() => (!engine.native && remoteProfile() === 'remote' ? '720' : 'original'));
  const [audioIndex, setAudioIndex] = useState(0);
  const [subtitles, setSubtitles] = useState<ISubtitleTrack[]>([]);
  const [subtitleId, setSubtitleId] = useState<number | null>(null);
  // Native player: is the display in HDR right now (null until the shell says)?
  const [displayHdr, setDisplayHdr] = useState<boolean | null>(null);
  const displayHdrRef = useRef<boolean | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number>(0);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [postPlay, setPostPlay] = useState(false);
  const [ppCount, setPpCount] = useState(COUNT_S);
  const [autoplayEp, setAutoplayEp] = useState(() => flagLoad(AP_EP_KEY, true));
  const [autoplaySuggest, setAutoplaySuggest] = useState(() => flagLoad(AP_SUGGEST_KEY, false));
  const [similarMovies, setSimilarMovies] = useState<IMovieCard[]>([]);
  const [featuredMovie, setFeaturedMovie] = useState<IMovieCard | null>(null);
  const [similarShows, setSimilarShows] = useState<ISeriesCard[]>([]);
  const [featuredShow, setFeaturedShow] = useState<ISeriesCard | null>(null);
  const postPlayRef = useRef(false);
  postPlayRef.current = postPlay;

  useEffect(() => {
    setSeekStart(urlStart);
    setPanel(null);
    setUpNextDismissed(false);
    postPlayRef.current = false;
    setPostPlay(false);
    setPpCount(COUNT_S);
    setSimilarMovies([]);
    setFeaturedMovie(null);
    setSimilarShows([]);
    setFeaturedShow(null);
    // The show (episode list, stills) is kept across episodes of the same show: it's reloaded by
    // the seriesId effect below only when the show changes. Clearing it here left Up Next and the
    // episode list empty after autoplay / Next, since the seriesId (and so that effect) didn't change.
    setHasFreeze(false);
    setAudioIndex(0);
    setSubtitles([]);
    setSubtitleId(null);
    seekTargetRef.current = null;
  }, [fileId, urlStart]);

  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    const query = new URLSearchParams({
      ...engine.sessionQuery(),
      start: String(Math.floor(seekStart)),
      quality: qualityId,
      audio: String(audioIndex),
    });
    waitingSet(true);
    setError('');
    void getJson<IPlaybackSession>(`/api/playback/${fileId}?${query}`).then((data) => {
      if (cancelled) return;
      startRef.current = engine.timelineStart(data);
      currentRef.current = data.startSeconds || 0;
      setCurrent(data.startSeconds || 0);
      setDuration(data.duration || data.file.duration || 0);
      setReadyEnd(data.startSeconds || 0);
      setInfo(data);
    }).catch((err) => {
      if (cancelled) return;
      waitingSet(false);
      setError(err instanceof Error ? err.message : 'Playback failed');
    });
    return () => { cancelled = true; };
  }, [engine, fileId, seekStart, qualityId, audioIndex]);

  useEffect(() => {
    if (!info?.seriesId) {
      setSeries(null);
      return;
    }
    let cancelled = false;
    setSeries((prev) => (prev?.id === info.seriesId ? prev : null));
    void getJson<ISeriesCard>(`/api/series/${info.seriesId}`).then((data) => {
      if (!cancelled) setSeries(data);
    });
    return () => { cancelled = true; };
  }, [info?.seriesId]);

  useEffect(() => {
    if (!info) return;
    waitingSet(true);
    engine.load(info, { rate: speed, volume, muted: () => mutedRef.current });
    return () => engine.unload();
  }, [engine, info]);

  const showChrome = useCallback(() => {
    setChromeOn(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!paused && !panel && !volOpen) setChromeOn(false);
    }, 3000);
  }, [panel, paused, volOpen]);

  useEffect(() => {
    showChrome();
    return () => window.clearTimeout(hideTimer.current);
  }, [showChrome, waiting, paused]);

  // Tracks / settings menus close on a press anywhere outside them (or their own button).
  // A press on the picture that only closes a menu doesn't also play / pause.
  const menuDismissedRef = useRef<EventTarget | null>(null);
  useEffect(() => {
    if (panel !== 'tracks' && panel !== 'settings') return;
    const onDown = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-player-menu]')) return;
      menuDismissedRef.current = event.target;
      setPanel(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [panel]);

  const itemKind = info?.file.movieId ? 'movie' : info?.file.episodeId ? 'episode' : info?.recording ? 'recording' : 'track';
  const itemId = info?.file.movieId || info?.file.episodeId || info?.file.trackId || (info?.recording ? info.file.id : '');

  const saveProgress = (position: number) => {
    if (!itemId || !duration) return;
    if (Math.abs(position - lastSaved.current) < 5) return;
    lastSaved.current = position;
    void putJson('/api/progress', {
      itemKind,
      itemId,
      positionSeconds: position,
      durationSeconds: duration,
    });
  };

  const flash = (text: string, ms = 700) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), ms);
  };

  const seekTo = (absolute: number, label?: string) => {
    if (!info) return;
    const target = Math.min(Math.max(0, absolute), duration || absolute);
    if (label) flash(label);
    const local = target - startRef.current;
    if (engine.canSeekInSession(info, local)) {
      currentRef.current = target;
      setCurrent(target);
      engine.seek(info.mode === 'direct' ? target : local);
      return;
    }
    // Outside what this HLS session covers: ask the server for a new one starting there. A
    // direct stream (video copied) can only start on a keyframe, often 2–3 s earlier; once it's
    // ready the player moves on to the exact target (catchUpSeek).
    engine.stopForRestart();
    seekTargetRef.current = target;
    startRef.current = Math.floor(target);
    currentRef.current = target;
    setCurrent(target);
    waitingSet(true);
    setSeekStart(Math.floor(target));
  };

  const togglePlay = () => {
    if (waitingRef.current) return;
    if (engine.paused) engine.play();
    else engine.pause();
  };

  const toggleFullscreen = () => {
    const shell = shellRef.current;
    if (!shell) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.requestFullscreen();
  };

  const volumeSet = (next: number) => {
    const value = Math.min(1, Math.max(0, next));
    setVolume(value);
    setMuted(value === 0);
    engine.setVolume(value);
    engine.setMuted(value === 0);
  };

  const speedSet = (value: number) => {
    setSpeed(value);
    engine.setRate(value);
  };

  const muteToggle = () => engine.setMuted(!engine.muted);

  const exitPlayer = () => {
    useVideoDock.getState().close();
    if (info?.seriesId) {
      navigate(`/tv/${info.seriesId}`);
      return;
    }
    if (info?.file.movieId) {
      navigate(`/movies/${info.file.movieId}`);
      return;
    }
    navigate('/');
  };

  const playFile = (id: string) => {
    navigate(`/play/${id}`, { replace: true });
  };

  /**
   * Details (or Esc): shrink to the dock and show what's playing: the movie's page, or the
   * episode's (its guest cast). The page opens at the top; playback carries on.
   */
  // The dock needs the desktop app's player-dock call to draw mpv's picture in it; an older
  // installed desktop app doesn't have it (the dock would be an empty box with sound), so it keeps
  // the full-screen player only there. The browser's <video> docks anywhere.
  const canDock = !engine.native || Boolean(window.mediaNinja?.player?.setDock);

  const minimize = () => {
    if (!canDock) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    setPanel(null);
    setVolOpen(false);
    const file = info?.file;
    const target = file?.episodeId ? `/episodes/${file.episodeId}`
      : file?.movieId ? `/movies/${file.movieId}`
        : info?.seriesId ? `/tv/${info.seriesId}` : '/';
    useVideoDock.getState().minimize();
    navigate(target, { replace: true });
  };

  /** Back to full screen at the same spot (the dock, or Esc). */
  const expand = () => {
    useVideoDock.getState().expand();
    navigate(`/play/${fileId}`, { replace: true });
  };

  /** The dock's stop: close the player and stay on the page. */
  const stopFromDock = () => useVideoDock.getState().close();

  const [dockHover, setDockHover] = useState(false);


  const qualitySet = (id: string) => {
    if (id === qualityId) return;
    setQualityId(id);
    setSeekStart(Math.floor(currentRef.current));
  };

  const audioSet = (index: number) => {
    if (index === audioIndex) return;
    setAudioIndex(index);
    // mpv switches in place; the browser needs a new session with that audio track.
    if (engine.setAudioTrack(index)) return;
    setSeekStart(Math.floor(currentRef.current));
  };

  const subtitleSet = (id: number | null) => {
    setSubtitleId(id);
    engine.setSubtitle(id);
  };

  const barTime = (event: PointerEvent<HTMLDivElement>) => ratioAt(event, barRef.current) * (duration || 0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (mini) {
        // The page underneath has the keyboard: only Esc (back to the player) and Space (play /
        // pause) when nothing else wants them.
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (event.key === 'Escape') {
          if (document.querySelector('[role="dialog"]')) return;
          event.preventDefault();
          expand();
          return;
        }
        if (event.code === 'Space' && !target?.closest('button, a, [role="button"]')) {
          event.preventDefault();
          togglePlay();
        }
        return;
      }
      if (event.target instanceof HTMLInputElement) return;
      const key = event.key.toLowerCase();
      if (event.code === 'Space' || key === 'k') { event.preventDefault(); if (!postPlay) togglePlay(); }
      if (event.key === 'ArrowRight') seekTo(currentRef.current + 30, '+30s');
      if (event.key === 'ArrowLeft') seekTo(currentRef.current - 10, '−10s');
      if (key === 'f') toggleFullscreen();
      if (key === 'm') muteToggle();
      if (key === 'c') setPanel((value) => (value === 'tracks' ? null : 'tracks'));
      if (key === 'n' && info?.nextFileId) playFile(info.nextFileId);
      if (event.key === 'Escape') {
        if (panel) { setPanel(null); return; }
        if (document.fullscreenElement) { void document.exitFullscreen(); return; }
        if (postPlay) return;
        if (canDock) minimize();
        else exitPlayer();
      }
    };
    const onFull = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
    };
  });

  const shown = scrub ?? current;
  const remaining = Math.max(0, duration - shown);
  const playedPct = duration ? (shown / duration) * 100 : 0;
  const readyPct = duration ? (readyEnd / duration) * 100 : 0;
  const readyLeft = duration ? (startRef.current / duration) * 100 : 0;
  const intro = info?.segments?.find((segment) => segment.kind === 'intro');
  const credits = info?.segments?.find((segment) => segment.kind === 'credits');
  // "Previously on…" recap or "tonight on…" preview before the intro (nightly "Detect intros").
  const opening = info?.segments?.find((segment) => segment.kind === 'recap' || segment.kind === 'preview');
  const inOpening = Boolean(opening && shown >= opening.startSeconds && shown < opening.endSeconds - SKIP_HIDE_BEFORE_END);
  // Hidden for the intro's last half second: a skip lands on the frame at the end, whose
  // timestamp can sit a few hundredths before it, and paused there the button came back.
  const inIntro = Boolean(intro && shown >= intro.startSeconds && shown < intro.endSeconds - SKIP_HIDE_BEFORE_END);
  const creditsStart = credits?.startSeconds ?? (duration > CREDITS_FALLBACK ? duration - CREDITS_FALLBACK : null);
  const inCredits = Boolean(
    !postPlay
    && !upNextDismissed
    && duration > 0
    && creditsStart != null
    && shown >= creditsStart
    && shown < duration - 0.05,
  );
  const isMovie = Boolean(info?.file.movieId);
  const locateEpisode = (id?: string | null) => {
    if (!id || !series?.seasons) return null;
    for (const season of series.seasons) {
      const episode = season.episodes.find((row) => row.files.some((file) => file.id === id));
      if (episode) return { season, episode };
    }
    return null;
  };
  const currentLoc = locateEpisode(fileId);
  const nextLoc = locateEpisode(info?.nextFileId);
  const seasonFinale = Boolean(currentLoc && nextLoc && nextLoc.season.seasonNumber !== currentLoc.season.seasonNumber);
  const seriesFinale = Boolean(info?.file.episodeId && !info.nextFileId);
  const suggestMode = isMovie || seriesFinale;
  const autoplayOn = suggestMode ? autoplaySuggest : autoplayEp;
  const showUpNext = inCredits && !suggestMode && Boolean(info?.nextFileId);
  const showMovieCredits = inCredits && suggestMode;
  // Desktop apps show minimise / maximise / close in the top-right corner (not in fullscreen): the
  // drag strip and title stop short of them and the episode list starts below them.
  const windowButtons = Boolean(window.mediaNinja?.window) && !fullscreen;
  /** The desktop app's player: the app's 64px top bar with the window buttons, instead of the web's large title. */
  const desktopBar = Boolean(window.mediaNinja?.window);
  const chromeVisible = chromeOn || paused || waiting || Boolean(panel) || hover !== null || volOpen;
  // mpv draws subtitles under this page: while the controls show, ask it to keep them above the
  // control bar (they'd sit under it, darkened); when the controls fade they go back down.
  const liftSubtitles = engine.native && chromeVisible && !postPlay && !mini;
  useEffect(() => {
    const api = window.mediaNinja?.player;
    if (!api?.setSubtitleLift) return;
    const top = barRef.current?.getBoundingClientRect().top;
    const share = liftSubtitles && top && window.innerHeight ? (window.innerHeight - top + 16) / window.innerHeight : 0;
    void api.setSubtitleLift(share);
  }, [liftSubtitles, fullscreen]);
  useEffect(() => () => { void window.mediaNinja?.player?.setSubtitleLift?.(0); }, []);

  // Native (mpv under the page): in the dock, mpv draws the video in the dock's rectangle (margins
  // as shares of the window) and the app page gets a dock-shaped hole (html.mn-native-dock).
  useEffect(() => {
    const api = window.mediaNinja?.player;
    if (!engine.native || !api?.setDock) return undefined;
    const apply = () => {
      if (!mini) {
        void api.setDock?.(null);
        return;
      }
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      void api.setDock?.({
        left: DOCK_GAP / w,
        right: Math.max(0, w - DOCK_GAP - DOCK_W) / w,
        top: Math.max(0, h - DOCK_GAP - DOCK_H) / h,
        bottom: DOCK_GAP / h,
      });
    };
    apply();
    document.documentElement.classList.toggle('mn-native-dock', mini);
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [engine, mini]);
  useEffect(() => () => {
    void window.mediaNinja?.player?.setDock?.(null);
    document.documentElement.classList.remove('mn-native-dock');
  }, []);
  useEffect(() => { if (!mini) setDockHover(false); }, [mini]);
  const showPause = waiting || !paused;
  // −10 · play · +30 sit in the bottom bar, so hovering doesn't bring up the big centre play
  // button; it only shows while paused (a click on the picture pauses / resumes).
  const centreVisible = !postPlay && chromeVisible && paused && !waiting;
  const heading = info?.title || (info ? titleFromFile(info.file) : 'Loading');
  const hdrKindLabel = hdrLabel(info?.file.hdrKind);
  const sourceQuality = qualityFromHeight(info?.file.height);
  // The file's quality and HDR badges, after what's playing (both top bars).
  const streamPills = (
    <>
      {sourceQuality ? <span className={PLAYER_PILL}>{sourceQuality}</span> : null}
      {hdrKindLabel ? (
        // Native player on an SDR display: the HDR picture is tone-mapped, so say so.
        engine.native && displayHdr === false ? (
          <span className={`${PLAYER_PILL} text-text-2`} title="The display is in SDR: the player tone-maps the HDR picture">
            {hdrKindLabel} · SDR
          </span>
        ) : (
          <span className={PLAYER_PILL} title={engine.native && displayHdr ? 'Windows HDR is on for this video' : undefined}>
            {hdrKindLabel}
          </span>
        )
      ) : null}
    </>
  );
  // mpv always plays the original file.
  const qualityOpts = engine.native
    ? [{ id: 'original', label: 'Original', sub: `${sourceQuality || 'source'} · direct play` }]
    : info?.qualities?.length ? info.qualities : qualityFallback(info?.file);
  const selectedQuality = qualityOpts.find((row) => row.id === qualityId) || qualityOpts[0];
  const volPct = `${(muted ? 0 : volume) * 100}%`;
  const hoverPct = hover ?? (duration ? shown / duration : 0);
  const hoverLeft = `clamp(100px, ${(hoverPct * 100).toFixed(2)}%, calc(100% - 100px))`;
  const chapterMarks = [opening?.endSeconds, intro?.startSeconds, intro?.endSeconds, credits?.startSeconds]
    .filter((value): value is number => typeof value === 'number' && duration > 0)
    .map((value) => (value / duration) * 100);
  const currentSeason = currentLoc?.season
    || series?.seasons?.find((season) => season.seasonNumber === info?.seasonNumber)
    || series?.seasons?.[0];
  const nextEpisode = nextLoc?.episode;
  const audioTracks = info?.audioTracks?.length
    ? info.audioTracks
    : (info?.file.audioCodecs || []).map((codec, index) => ({
      index,
      streamIndex: index,
      language: null,
      title: null,
      codec,
      channels: null,
      channelLayout: null,
      isDefault: index === 0,
    }));
  const selectedAudio = audioTracks.find((track) => track.index === audioIndex) || audioTracks[0];
  const audioName = selectedAudio
    ? audioTrackLabel(selectedAudio)
    : audioLabel(info?.file.audioCodecs || []) || 'Audio';

  const laterEpisodes = (nextLoc?.season.episodes || []).filter((episode) => episode.episodeNumber > (nextLoc?.episode.episodeNumber || 0)).slice(0, 4);

  const playEpisode = (episode?: IEpisode | null) => {
    const id = episodeFileId(episode);
    if (id) playFile(id);
  };

  const playMovieId = (id: string) => {
    void getJson<IMovieCard>(`/api/movies/${id}`).then((movie) => {
      const file = preferredFileId(movie.files);
      if (file) playFile(file);
      else navigate(`/movies/${id}`);
    });
  };

  const playSeriesId = (id: string) => {
    void getJson<ISeriesCard>(`/api/series/${id}`).then((show) => {
      const episodes = (show.seasons || []).flatMap((season) => season.episodes);
      const next = episodes.find((episode) => !episode.playback.watched && episodeFileId(episode)) || episodes.find((episode) => episodeFileId(episode));
      const file = episodeFileId(next);
      if (file) playFile(file);
      else navigate(`/tv/${id}`);
    });
  };

  const openPostPlay = useCallback(() => {
    if (postPlayRef.current) return;
    if (useVideoDock.getState().mode === 'mini') {
      useVideoDock.getState().expand();
      navigate(`/play/${fileId}`, { replace: true });
    }
    postPlayRef.current = true;
    setPostPlay(true);
    setPpCount(COUNT_S);
    setPanel(null);
    if (!engine.paused) engine.pause();
    if (itemId && duration) {
      lastSaved.current = 0;
      void putJson('/api/progress', {
        itemKind,
        itemId,
        positionSeconds: duration,
        durationSeconds: duration,
        watched: true,
      });
    }
  }, [duration, engine, itemId, itemKind, fileId, navigate]);

  const replay = () => {
    postPlayRef.current = false;
    setPostPlay(false);
    setUpNextDismissed(false);
    setPpCount(COUNT_S);
    // A new server session (HLS, start outside it) starts playing by itself.
    const inSession = Boolean(info && engine.canSeekInSession(info, -startRef.current));
    seekTo(0);
    if (inSession) engine.play();
  };

  const playNext = () => {
    if (nextLoc) {
      flash(`Now playing · ${nextLoc.episode.title}`, 1600);
      playEpisode(nextLoc.episode);
      return;
    }
    if (suggestMode && featuredMovie?.id) {
      flash(`Now playing · ${featuredMovie.title}`, 1600);
      playMovieId(featuredMovie.id);
      return;
    }
    if (suggestMode && featuredShow?.id) {
      flash(`Now playing · ${featuredShow.title}`, 1600);
      playSeriesId(featuredShow.id);
      return;
    }
  };

  const toggleAutoplay = () => {
    if (suggestMode) {
      const next = !autoplaySuggest;
      setAutoplaySuggest(next);
      flagSave(AP_SUGGEST_KEY, next);
    } else {
      const next = !autoplayEp;
      setAutoplayEp(next);
      flagSave(AP_EP_KEY, next);
    }
    setPpCount(COUNT_S);
  };

  const upNextStarted = useRef(false);
  useEffect(() => {
    if (!showUpNext) {
      upNextStarted.current = false;
      return;
    }
    if (scrub !== null || !autoplayEp || !info?.nextFileId || remaining > 15 || upNextStarted.current) return;
    upNextStarted.current = true;
    playFile(info.nextFileId);
  }, [showUpNext, autoplayEp, info?.nextFileId, remaining, scrub]);

  useEffect(() => {
    if (!postPlay || !autoplayOn) return;
    const timer = window.setInterval(() => {
      setPpCount((left) => {
        if (left <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return left - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [postPlay, autoplayOn]);

  const postPlayStarted = useRef(false);
  useEffect(() => {
    if (!postPlay) {
      postPlayStarted.current = false;
      return;
    }
    if (!autoplayOn || ppCount > 0 || postPlayStarted.current) return;
    postPlayStarted.current = true;
    playNext();
  }, [postPlay, autoplayOn, ppCount]);

  useEffect(() => {
    const movieId = info?.file.movieId;
    if (!movieId || !suggestMode) return;
    let cancelled = false;
    void getJson<IMovieCard[]>(`/api/movies/${movieId}/similar?next=1`).then((rows) => {
      if (cancelled) return;
      setSimilarMovies(rows);
      const first = rows[0];
      if (first) {
        void getJson<IMovieCard>(`/api/movies/${first.id}`).then((full) => {
          if (!cancelled) setFeaturedMovie(full);
        }).catch(() => undefined);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [info?.file.movieId, suggestMode]);

  useEffect(() => {
    if (!seriesFinale || !series) return;
    let cancelled = false;
    void getJson<ISeriesCard[]>(`/api/series/${series.id}/similar`).then((rows) => {
      if (cancelled) return;
      const picks = rows.slice(0, 8);
      setSimilarShows(picks);
      const first = picks[0];
      if (first) {
        void getJson<ISeriesCard>(`/api/series/${first.id}`).then((full) => {
          if (!cancelled) setFeaturedShow(full);
        });
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [seriesFinale, series]);

  const counting = postPlay && autoplayOn;
  const apLabel = suggestMode ? 'Autoplay suggestions' : 'Autoplay next episode';
  const apSub = autoplayOn ? 'On · starts after 10s' : 'Off';
  const upNextTag = `${seasonFinale ? 'NEXT SEASON' : 'UP NEXT'}${autoplayEp ? ` · ${Math.max(0, Math.ceil(remaining - 15))}s` : ''}`;
  const upNextFill = autoplayEp ? `${Math.min(100, (1 - Math.max(0, remaining - 15) / 10) * 100)}%` : '0%';
  const upNextTitle = nextEpisode
    ? (seasonFinale
      ? `S${nextLoc?.season.seasonNumber} · E${nextEpisode.episodeNumber} — ${nextEpisode.title}`
      : `E${nextEpisode.episodeNumber} — ${nextEpisode.title}`)
    : (info?.nextTitle || 'Next episode');
  const upNextMeta = [
    seasonFinale ? (nextLoc?.season.title || `Season ${nextLoc?.season.seasonNumber}`) : null,
    episodeMinutes(nextEpisode) ? `${episodeMinutes(nextEpisode)}m` : null,
  ].filter(Boolean).join(' · ');

  const seriesTitle = series?.title || heading;
  const seasonN = currentLoc?.season.seasonNumber;
  const nextSeasonN = nextLoc?.season.seasonNumber;
  const seasonCount = currentLoc?.season.episodes.length || 0;
  const seriesCount = series?.episodeCount || series?.seasons?.reduce((n, s) => n + s.episodes.length, 0) || 0;
  const featuredMoviePick = featuredMovie || similarMovies[0] || null;
  const featuredShowPick = featuredShow || similarShows[0] || null;
  const episodeRows = (episodes: IEpisode[]): IPostPlayRow[] => episodes.map((episode) => ({
    id: episode.id,
    title: `E${episode.episodeNumber} — ${episode.title}`,
    meta: episodeMinutes(episode) ? runtimeLabel(episodeMinutes(episode)) : '',
    imageUrl: episode.stillUrl,
    onPick: () => playEpisode(episode),
  }));

  let ppFinishedTag = '✓ FINISHED';
  let ppFinishedLabel = heading;
  let ppKicker = '';
  let ppTitle = heading;
  let ppMeta = '';
  let ppSynopsis: string | null | undefined;
  let ppImage: string | null | undefined;
  let ppPlayStatic = '▶ Play';
  let ppSecondary = 'Back';
  let ppOnSecondary = exitPlayer;
  let ppRowTitle = '';
  let ppRows: IPostPlayRow[] = [];

  if (isMovie) {
    ppFinishedLabel = [info?.title || heading, info?.subtitle?.split(' · ')[0]].filter(Boolean).join(' · ');
    const nextInCollection = Boolean(featuredMoviePick && similarMovies.find((row) => row.id === featuredMoviePick.id)?.reason === 'Next in collection');
    ppKicker = nextInCollection ? 'NEXT IN THE COLLECTION' : `BECAUSE YOU WATCHED ${(info?.title || heading).toUpperCase()}`;
    ppTitle = featuredMoviePick?.title || 'More like this';
    ppMeta = [
      featuredMoviePick?.year,
      runtimeLabel(featuredMoviePick?.runtime),
      qualityMeta(featuredMoviePick?.quality, featuredMoviePick?.hdr),
      featuredMoviePick?.rating,
    ].filter(Boolean).join(' · ');
    ppSynopsis = featuredMoviePick?.overview;
    ppImage = featuredMoviePick?.posterUrl || featuredMoviePick?.backdropUrl;
    ppSecondary = 'Back to Movies';
    ppOnSecondary = () => navigate('/movies');
    ppRowTitle = 'More like this';
    ppRows = similarMovies.filter((row) => row.id !== featuredMoviePick?.id).slice(0, 5).map((row) => ({
      id: row.id,
      title: row.title,
      meta: [row.year, row.reason].filter(Boolean).join(' · '),
      imageUrl: row.posterUrl,
      to: `/movies/${row.id}`,
      onPick: () => navigate(`/movies/${row.id}`),
    }));
  } else if (seriesFinale) {
    const seasons = featuredShowPick?.seasonCount || featuredShowPick?.seasons?.length;
    const eps = featuredShowPick?.episodeCount;
    const firstSeason = featuredShowPick?.seasons?.[0];
    const firstEp = firstSeason?.episodes.find((episode) => episodeFileId(episode));
    ppFinishedTag = '✓ SERIES COMPLETE';
    ppFinishedLabel = `${seriesTitle} · ${seriesCount} of ${seriesCount} episodes watched`;
    ppKicker = `BECAUSE YOU WATCHED ${seriesTitle.toUpperCase()}`;
    ppTitle = featuredShowPick?.title || 'More shows like this';
    ppMeta = [
      seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : null,
      eps ? `${eps} episode${eps === 1 ? '' : 's'}` : null,
      featuredShowPick?.studios?.[0],
    ].filter(Boolean).join(' · ');
    ppSynopsis = featuredShowPick?.overview;
    ppImage = featuredShowPick?.backdropUrl || featuredShowPick?.posterUrl;
    ppPlayStatic = firstSeason && firstEp
      ? `▶ Play S${firstSeason.seasonNumber} E${firstEp.episodeNumber}`
      : '▶ Play';
    ppSecondary = 'Back to TV Shows';
    ppOnSecondary = () => navigate('/tv');
    ppRowTitle = 'More shows like this';
    ppRows = similarShows.filter((row) => row.id !== featuredShowPick?.id).slice(0, 5).map((row) => ({
      id: row.id,
      title: row.title,
      meta: row.seasonCount ? `${row.seasonCount} season${row.seasonCount === 1 ? '' : 's'}` : '',
      imageUrl: row.backdropUrl || row.posterUrl,
      onPick: () => navigate(`/tv/${row.id}`),
    }));
  } else if (seasonFinale && nextLoc && nextEpisode) {
    ppFinishedTag = `✓ SEASON ${seasonN} COMPLETE`;
    ppFinishedLabel = `${seriesTitle} · ${seasonCount} of ${seasonCount} episodes watched`;
    ppKicker = `SEASON ${nextSeasonN} · E${nextEpisode.episodeNumber}`;
    ppTitle = nextEpisode.title;
    ppMeta = [
      episodeMinutes(nextEpisode) ? runtimeLabel(episodeMinutes(nextEpisode)) : null,
      nextEpisode.airDate?.slice(0, 4) || (series?.year ? String(series.year) : ''),
      `${nextLoc.season.episodes.length} episodes in season`,
    ].filter(Boolean).join(' · ');
    ppSynopsis = nextEpisode.overview;
    ppImage = nextEpisode.stillUrl;
    ppPlayStatic = `▶ Start Season ${nextSeasonN}`;
    ppSecondary = 'All seasons';
    ppOnSecondary = () => { if (info?.seriesId) navigate(`/tv/${info.seriesId}`); };
    ppRowTitle = nextLoc.season.title || `Season ${nextSeasonN}`;
    ppRows = episodeRows(laterEpisodes);
  } else if (nextLoc && nextEpisode) {
    ppFinishedLabel = `${seriesTitle} · S${seasonN} E${currentLoc?.episode.episodeNumber} — ${currentLoc?.episode.title || heading}`;
    ppKicker = `UP NEXT · S${nextLoc.season.seasonNumber} · E${nextEpisode.episodeNumber}`;
    ppTitle = nextEpisode.title;
    ppMeta = [
      episodeMinutes(nextEpisode) ? runtimeLabel(episodeMinutes(nextEpisode)) : null,
      nextEpisode.airDate?.slice(0, 4) || (series?.year ? String(series.year) : ''),
    ].filter(Boolean).join(' · ');
    ppSynopsis = nextEpisode.overview;
    ppImage = nextEpisode.stillUrl;
    ppPlayStatic = `▶ Play E${nextEpisode.episodeNumber}`;
    ppSecondary = 'All episodes';
    ppOnSecondary = () => { if (info?.seriesId) navigate(`/tv/${info.seriesId}`); };
    ppRowTitle = `Later in Season ${nextLoc.season.seasonNumber}`;
    ppRows = episodeRows(laterEpisodes);
  }

  const ppPlayLabel = counting ? `Playing in ${ppCount}s` : ppPlayStatic;

  // After a restarted stream comes up: if it started before the seek target (keyframe), go on
  // to the target within it. Retried briefly while the first segments are still arriving.
  const catchUpSeek = (attempt = 0) => {
    const target = seekTargetRef.current;
    if (target == null || !info) return;
    if (target - currentRef.current < 0.3) {
      seekTargetRef.current = null;
      return;
    }
    const local = target - startRef.current;
    if (engine.canSeekInSession(info, local)) {
      seekTargetRef.current = null;
      currentRef.current = target;
      setCurrent(target);
      engine.seek(info.mode === 'direct' ? target : local);
    } else if (attempt < 10) {
      window.setTimeout(() => catchUpSeek(attempt + 1), 300);
    } else {
      seekTargetRef.current = null;
    }
  };

  handlersRef.current = {
    onReady: () => {
      waitingSet(false);
      catchUpSeek();
    },
    onError: (message) => {
      waitingSet(false);
      setError(message);
    },
    onPlayState: (isPaused) => setPaused(isPaused),
    onStall: (stalledNow) => {
      if (!stalledNow) setStalled(false);
      else if (!waitingRef.current) setStalled(true);
    },
    onTime: (local, readyLocal) => {
      if (waitingRef.current) return;
      const abs = startRef.current + local;
      currentRef.current = abs;
      setCurrent(abs);
      setReadyEnd(startRef.current + readyLocal);
      saveProgress(abs);
      if (duration && abs >= duration - 0.35) openPostPlay();
    },
    onEnded: () => openPostPlay(),
    onVolume: (value, isMuted) => {
      if (waitingRef.current) return;
      setVolume(value);
      setMuted(isMuted);
    },
    onSubtitles: (tracks, selected) => {
      setSubtitles(tracks);
      setSubtitleId(selected);
    },
    onDisplay: (state) => {
      if (typeof state.hdrOn !== 'boolean') return;
      // Say so when the shell switches the display into HDR for this video.
      if (state.hdrOn && displayHdrRef.current === false && hdrKindLabel) flash('HDR on', 1600);
      displayHdrRef.current = state.hdrOn;
      setDisplayHdr(state.hdrOn);
    },
    isWaiting: () => waitingRef.current,
  };

  // `key` is the option's identity (track id / index): labels repeat, e.g. two "Portuguese" PGS tracks.
  const optionRow = (key: string, label: string, sub: string, selected: boolean, onPick: () => void) => (
    <button
      type="button"
      key={key}
      onClick={onPick}
      className="flex min-h-10 items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm hover:bg-white/[0.08]"
      style={{ color: selected ? '#F2F0EB' : '#A8A6A0' }}
    >
      <span className="w-3.5 text-[13px] text-accent">{selected ? '✓' : ''}</span>
      <span className="flex flex-col">
        <span>{label}</span>
        {sub ? <span className="font-mono text-[11px] text-text-3">{sub}</span> : null}
      </span>
    </button>
  );

  return (
    <div
      ref={shellRef}
      data-screen-label="Player"
      className={`fixed text-[#F2F0EB] outline-none ${engine.native ? '' : 'bg-black'} ${mini
        ? `z-[60] cursor-pointer overflow-hidden rounded-xl shadow-[0_20px_50px_#000000b3] outline outline-1 -outline-offset-1 ${dockHover ? 'outline-accent/40' : 'outline-white/10'}`
        : `z-50 ${postPlay || chromeVisible ? 'cursor-default' : 'cursor-none'}`}`}
      // Native: the video is under the page. Alpha 1/255 is invisible, but fully transparent
      // pixels let the mouse fall through to the video window, so the controls never came back.
      style={{
        ...(engine.native ? { background: 'rgba(0, 0, 0, 0.004)' } : null),
        ...(mini
          ? { left: DOCK_GAP, bottom: DOCK_GAP, width: DOCK_W, height: DOCK_H }
          : { left: 0, bottom: 0, width: '100vw', height: '100dvh' }),
      }}
      tabIndex={mini ? -1 : 0}
      onMouseMove={mini ? undefined : showChrome}
      onMouseEnter={mini ? () => setDockHover(true) : undefined}
      onMouseLeave={mini ? () => setDockHover(false) : undefined}
    >
      {engine.videoRef ? (
        <video
          ref={engine.videoRef}
          className={`h-full w-full bg-black object-contain ${waiting ? 'opacity-0' : 'opacity-100'}`}
          playsInline
          muted={waiting || muted}
        />
      ) : null}
      <canvas
        ref={freezeCanvasRef}
        className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${waiting && hasFreeze ? 'opacity-100' : 'opacity-0'}`}
      />
      {/* Click the picture to pause / resume. */}
      {mini ? <div className="absolute inset-0" title="Back to player (Esc)" onClick={expand} /> : null}
      {!postPlay && !mini ? (
        <div
          className="absolute inset-0"
          onClick={(event) => {
            const dismissed = menuDismissedRef.current === event.target;
            menuDismissedRef.current = null;
            showChrome();
            if (!dismissed) togglePlay();
          }}
        />
      ) : null}
      {/* Desktop apps: the player has no header, so its top strip is the window's title bar
          (drag to move, double-click to maximise; .mn-drag only acts with html.mn-desktop). */}
      {!fullscreen && !postPlay && !mini ? <div className={`mn-drag absolute left-0 top-0 h-16 ${windowButtons ? 'right-[173px]' : 'right-0'}`} /> : null}

      {waiting || stalled ? (
        <div className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 ${waiting && hasFreeze ? 'bg-black/40' : waiting ? 'bg-black' : 'bg-black/35'}`}>
          <NinjaEqLoader size={mini ? 40 : 88} />
          {!mini ? <span className="font-mono text-xs tracking-[0.06em] text-text-2">BUFFERING</span> : null}
        </div>
      ) : null}
      {error ? <p className="absolute inset-x-0 top-24 z-10 px-8 text-center text-red-400">{error}</p> : null}

      {!mini ? (
        <>
      <div className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${!postPlay && chromeVisible ? 'opacity-100' : 'opacity-0'}`}>
        <div className="absolute inset-x-0 top-0 h-[180px] bg-gradient-to-b from-black/80 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[260px] bg-gradient-to-t from-black/90 to-transparent" />

        {/* Top bar. Web: back, the title large and what's playing under it. Desktop app: the app's own
            64px top bar (Layout.tsx: back, then "Title · S2 · E4 · Name", the window buttons), kept
            see-through over the picture; it's the window's drag area. */}
        {desktopBar ? (
          <div className={`absolute inset-x-0 top-0 flex h-16 items-center gap-2.5 pl-4 [text-shadow:0_1px_3px_#00000099] ${fullscreen ? '' : 'mn-drag'} ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}>
            <button
              type="button"
              title="Back"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base text-[#D6D3CC] hover:bg-surface-2 hover:text-text-1"
              onClick={exitPlayer}
            >
              ‹
            </button>
            <div className="flex min-w-0 flex-1 items-baseline gap-2.5 overflow-hidden whitespace-nowrap">
              <span className="shrink-0 font-display text-[17px] font-bold tracking-[-0.01em] text-text-1">{heading}</span>
              {info?.subtitle ? <span className="truncate text-sm text-[#D6D3CC]">{info.subtitle}</span> : null}
              {sourceQuality || hdrKindLabel ? <span className="flex shrink-0 items-center gap-1.5 self-center">{streamPills}</span> : null}
            </div>
            <WindowControls overVideo />
          </div>
        ) : (
          <div className={`absolute inset-x-0 top-0 flex items-start gap-4 px-8 pt-6 ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}>
            <button
              type="button"
              title="Back"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#F2F0EB] hover:bg-white/[0.12]"
              onClick={exitPlayer}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <div className="min-w-0 pt-0.5">
              <div className="truncate font-display text-[22px] font-bold leading-[1.15] tracking-[-0.01em]">{heading}</div>
              {info && (info.subtitle || sourceQuality || hdrKindLabel) ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#D6D3CC]">
                  {info.subtitle ? <span>{info.subtitle}</span> : null}
                  {info.subtitle && (sourceQuality || hdrKindLabel) ? <span className="text-text-3">·</span> : null}
                  {streamPills}
                </div>
              ) : null}
            </div>
          </div>
        )}

        {/* Centre play / pause, shown while paused (−10 s / +30 s live in the bottom bar). */}
        <div className={`absolute inset-0 flex items-center justify-center transition-opacity duration-300 ${centreVisible ? 'opacity-100' : 'opacity-0'}`}>
          <button
            type="button"
            title={waiting ? 'Starting playback' : showPause ? 'Pause (Space)' : 'Play (Space)'}
            disabled={waiting}
            className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#F2F0EB] text-[#0B0B0D] hover:bg-white disabled:opacity-50 disabled:hover:bg-[#F2F0EB] ${centreVisible ? 'pointer-events-auto' : ''}`}
            onClick={() => { showChrome(); togglePlay(); }}
          >
            {showPause ? (
              <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
            ) : (
              <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
            )}
          </button>
        </div>

        {inOpening && opening ? (
          <button
            type="button"
            className={`absolute bottom-[150px] right-8 flex h-12 items-center gap-2.5 rounded-lg bg-[#F2F0EB] px-[22px] text-[15px] font-semibold text-[#0B0B0D] shadow-[0_12px_32px_#00000080] hover:bg-white ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}
            onClick={() => seekTo(opening.endSeconds + SKIP_PAST_END)}
          >
            {opening.kind === 'recap' ? 'Skip recap' : 'Skip preview'}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5l9 7-9 7zM16 5h3v14h-3z" /></svg>
          </button>
        ) : null}

        {inIntro && intro ? (
          <button
            type="button"
            className={`absolute bottom-[150px] right-8 flex h-12 items-center gap-2.5 rounded-lg bg-[#F2F0EB] px-[22px] text-[15px] font-semibold text-[#0B0B0D] shadow-[0_12px_32px_#00000080] hover:bg-white ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}
            onClick={() => seekTo(intro.endSeconds + SKIP_PAST_END)}
          >
            Skip intro
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5l9 7-9 7zM16 5h3v14h-3z" /></svg>
          </button>
        ) : null}

        <div className={`absolute inset-x-0 bottom-0 px-8 pb-6 ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}>
          <div
            ref={barRef}
            className="relative flex h-7 cursor-pointer items-center"
            onPointerMove={(event) => setHover(ratioAt(event, barRef.current))}
            onPointerLeave={() => { if (scrub === null) setHover(null); }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setScrub(barTime(event));
              setHover(ratioAt(event, barRef.current));
            }}
            onPointerUp={(event) => {
              const next = barTime(event);
              setScrub(null);
              if (duration && next >= duration - 1.25) {
                openPostPlay();
                return;
              }
              seekTo(next);
            }}
          >
            {hover !== null && duration ? (
              <div className="pointer-events-none absolute bottom-8 flex -translate-x-1/2 flex-col items-center gap-2" style={{ left: hoverLeft }}>
                <span className="rounded bg-[#0B0B0Dcc] px-2 py-0.5 font-mono text-[13px] font-medium">{timeLabel(hover * duration)}</span>
              </div>
            ) : null}
            <div className={`relative w-full rounded-[3px] bg-white/[0.18] transition-[height] duration-100 ${hover !== null ? 'h-1.5' : 'h-1'}`}>
              <div className="absolute inset-y-0 rounded-[3px] bg-white/30" style={{ left: `${readyLeft}%`, width: `${Math.max(0, readyPct - readyLeft)}%` }} />
              {chapterMarks.map((mark, index) => (
                <div key={index} className="absolute inset-y-0 w-[3px] bg-black/70" style={{ left: `${mark}%` }} />
              ))}
              <div className="absolute inset-y-0 left-0 rounded-[3px] bg-accent" style={{ width: `${playedPct}%` }} />
              <div
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_0_4px_#E8BC5A33] transition-transform duration-100"
                style={{ left: `${playedPct}%`, transform: `translate(-50%, -50%) scale(${hover !== null ? 1 : 0})` }}
              />
            </div>
          </div>

          <div className="mt-1.5 flex items-center gap-1">
            {/* −10 · play / pause · +30 live here; the centre row only appears while paused. */}
            <button
              type="button"
              title="Back 10s (←)"
              className="relative flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/[0.12]"
              onClick={() => seekTo(currentRef.current - 10, '−10s')}
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 5h11a3 3 0 0 1 3 3v2a3 3 0 0 1-3 3h-1" /><path d="M7.5 2.5L5 5l2.5 2.5" /></svg>
              <span className="absolute left-4 top-[29px] -translate-x-1/2 -translate-y-1/2 text-[10px] font-semibold tabular-nums leading-none">10</span>
            </button>
            <button
              type="button"
              title={waiting ? 'Starting playback' : showPause ? 'Pause (Space)' : 'Play (Space)'}
              disabled={waiting}
              className="mx-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F2F0EB] text-[#0B0B0D] hover:bg-white disabled:opacity-50 disabled:hover:bg-[#F2F0EB]"
              onClick={togglePlay}
            >
              {showPause ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
              )}
            </button>
            <button
              type="button"
              title="Forward 30s (→)"
              className="relative flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/[0.12]"
              onClick={() => seekTo(currentRef.current + 30, '+30s')}
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M19 5H8a3 3 0 0 0-3 3v2a3 3 0 0 0 3 3h1" /><path d="M16.5 2.5L19 5l-2.5 2.5" /></svg>
              <span className="absolute right-4 top-[29px] translate-x-1/2 -translate-y-1/2 text-[10px] font-semibold tabular-nums leading-none">30</span>
            </button>
            <div className="ml-4 whitespace-nowrap font-mono text-sm">
              <span>{timeLabel(shown)}</span>
              <span className="text-text-3"> / {timeLabel(duration)}</span>
            </div>

            <div className="relative ml-auto flex items-center gap-1">
              {info?.nextFileId ? (
                <IconBtn wide title="Next episode (N)" onClick={() => { if (info.nextFileId) playFile(info.nextFileId); }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5l9 7-9 7zM16 5h3v14h-3z" /></svg>
                  Next
                </IconBtn>
              ) : null}
              {series ? (
                <IconBtn title="Episodes" active={panel === 'episodes'} onClick={() => setPanel((value) => (value === 'episodes' ? null : 'episodes'))}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M7 19h14M21 9v10" /></svg>
                </IconBtn>
              ) : null}
              <div
                className="relative"
                onMouseEnter={() => {
                  window.clearTimeout(volTimer.current);
                  setVolOpen(true);
                }}
                onMouseLeave={() => {
                  window.clearTimeout(volTimer.current);
                  volTimer.current = window.setTimeout(() => setVolOpen(false), 250);
                }}
              >
                {volOpen ? (
                  <div className="mn-no-drag absolute bottom-11 left-1/2 z-[70] -translate-x-1/2 pb-2">
                    <div className="flex w-11 flex-col items-center gap-2.5 rounded-[22px] border border-line bg-[#141417f2] pb-3 pt-3.5 shadow-[0_16px_40px_#000000b3] backdrop-blur-[16px]">
                      <div
                        ref={volRef}
                        className="flex h-[120px] w-6 cursor-pointer justify-center"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.setPointerCapture(event.pointerId);
                          volumeSet(ratioY(event, volRef.current));
                        }}
                        onPointerMove={(event) => {
                          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                          volumeSet(ratioY(event, volRef.current));
                        }}
                      >
                        <div className="relative h-full w-1 rounded-sm bg-white/[0.18]">
                          <div className="absolute inset-x-0 bottom-0 rounded-sm bg-[#F2F0EB]" style={{ height: volPct }} />
                          <div
                            className="absolute left-1/2 h-3.5 w-3.5 rounded-full bg-[#F2F0EB] shadow-[0_2px_6px_#00000080]"
                            style={{ bottom: volPct, margin: '0 0 -7px -7px' }}
                          />
                        </div>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-text-2">{Math.round((muted ? 0 : volume) * 100)}</span>
                    </div>
                  </div>
                ) : null}
                <button
                  type="button"
                  title="Mute (M)"
                  className={`flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/[0.12] ${volOpen ? 'bg-white/[0.12]' : ''}`}
                  onClick={muteToggle}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor" />
                    {muted || volume === 0
                      ? <path d="M16 9l5 6M21 9l-5 6" />
                      : volume > 0.5
                        ? <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />
                        : <path d="M16 8.5a5 5 0 0 1 0 7" />}
                  </svg>
                </button>
              </div>
              <IconBtn menu title="Audio & subtitles (C)" active={panel === 'tracks'} onClick={() => setPanel((value) => (value === 'tracks' ? null : 'tracks'))}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 12h4M13 12h4M7 15.5h7" /></svg>
              </IconBtn>
              <IconBtn menu title="Quality & speed" active={panel === 'settings'} onClick={() => setPanel((value) => (value === 'settings' ? null : 'settings'))}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
              </IconBtn>
              {canDock ? (
                <IconBtn title="Minimize and show details (Esc)" onClick={minimize}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <rect x="11.5" y="12" width="7" height="5.5" rx="1" fill="currentColor" stroke="none" />
                  </svg>
                </IconBtn>
              ) : null}
              <IconBtn title="Fullscreen (F)" onClick={toggleFullscreen}>
                {fullscreen ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M20 15v5h-5" /></svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
                )}
              </IconBtn>

              {panel === 'tracks' ? (
                <div data-player-menu="" className={`${PLAYER_MENU} grid w-[440px] grid-cols-2 items-start gap-1 p-2`}>
                  <div className="flex flex-col gap-0.5">
                    <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Audio</div>
                    {audioTracks.length
                      ? audioTracks.map((track) => optionRow(
                        `audio-${track.index}`,
                        audioTrackLabel(track),
                        audioTrackSub(track),
                        track.index === audioIndex,
                        () => audioSet(track.index),
                      ))
                      : optionRow('audio-none', 'Audio', 'None', true, () => undefined)}
                  </div>
                  <div className="flex flex-col gap-0.5 border-l border-line pl-1">
                    <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Subtitles</div>
                    {optionRow('sub-off', 'Off', '', subtitleId === null, () => subtitleSet(null))}
                    {subtitles.map((track) => optionRow(`sub-${track.id}`, track.label, track.sub, track.id === subtitleId, () => subtitleSet(track.id)))}
                  </div>
                </div>
              ) : null}

              {panel === 'settings' ? (
                <div data-player-menu="" className={`${PLAYER_MENU} w-[440px]`}>
                  <div className="grid grid-cols-2 gap-1 p-2">
                    <div className="flex flex-col gap-0.5">
                      <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Quality</div>
                      {qualityOpts.map((row) => optionRow(`q-${row.id}`, row.label, row.sub, row.id === qualityId, () => qualitySet(row.id)))}
                    </div>
                    <div className="flex flex-col gap-0.5 border-l border-line pl-1">
                      <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Speed</div>
                      {SPEEDS.map((value, index) => optionRow(`speed-${value}`, SPEED_LABELS[index], '', speed === value, () => speedSet(value)))}
                    </div>
                  </div>
                  <div className="border-t border-line px-5 py-3">
                    <PlayerSwitch on={autoplayOn} label={apLabel} sub={apSub} onToggle={toggleAutoplay} />
                  </div>
                  <div className="border-t border-line px-5 py-3 font-mono text-[11px] leading-relaxed text-text-3">
                    {info?.mode === 'direct' && qualityId === 'original'
                      ? `${codecLabel(info.file.videoCodec)} ${sourceQuality || ''} · ${audioName} · playing the original file`
                      : qualityId === 'original'
                        ? `Converting for this browser · ${codecLabel(info?.file.videoCodec)} → H.264 ${sourceQuality || ''}`
                        : `Converting for this browser · ${codecLabel(info?.file.videoCodec)} → H.264 ${selectedQuality?.label || ''} · ${selectedQuality?.sub || ''}`}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {showUpNext && info?.nextFileId ? (
        <div className="absolute bottom-[150px] right-8 flex w-[380px] flex-col overflow-hidden rounded-xl border border-line bg-[#141417f2] shadow-[0_20px_50px_#000000b3] backdrop-blur-md">
          <div className="relative aspect-video outline outline-1 outline-offset-[-1px] outline-white/10" style={{ background: nextEpisode?.stillUrl ? '#141417' : posterTone(info.nextTitle || 'Next') }}>
            {nextEpisode?.stillUrl ? <img src={artSized(nextEpisode.stillUrl, 400)} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
            <span className="absolute left-3.5 top-3 font-mono text-[11px] tracking-[0.08em] text-accent">{upNextTag}</span>
          </div>
          <div className="flex flex-col gap-3.5 p-4">
            <div>
              <div className="text-base font-semibold">{upNextTitle}</div>
              {upNextMeta ? <div className="mt-1 font-mono text-xs text-text-3">{upNextMeta}</div> : null}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="relative flex h-11 flex-1 items-center justify-center overflow-hidden rounded-lg bg-accent text-sm font-semibold text-accent-on hover:bg-accent-hover"
                onClick={() => { if (info.nextFileId) playFile(info.nextFileId); }}
              >
                <div className="absolute inset-y-0 left-0 bg-black/15" style={{ width: upNextFill, transition: 'width 1s linear' }} />
                <span className="relative">▶ Play now</span>
              </button>
              <button
                type="button"
                className="h-11 rounded-lg bg-white/[0.12] px-4 text-sm font-medium hover:bg-white/[0.18]"
                onClick={() => setUpNextDismissed(true)}
              >
                Watch credits
              </button>
            </div>
            <div className="border-t border-line pt-3">
              <PlayerSwitch on={autoplayEp} label="Autoplay next episode" onToggle={toggleAutoplay} />
            </div>
          </div>
        </div>
      ) : null}

      {showMovieCredits ? (
        <div className="absolute bottom-[150px] right-8 flex gap-2">
          <button
            type="button"
            className="flex h-12 items-center rounded-lg border border-line bg-[#141417e6] px-5 text-[15px] font-medium backdrop-blur-md hover:bg-surface-2"
            onClick={() => setUpNextDismissed(true)}
          >
            Watch credits
          </button>
          <button
            type="button"
            className="flex h-12 items-center gap-2.5 rounded-lg bg-[#F2F0EB] px-[22px] text-[15px] font-semibold text-[#0B0B0D] shadow-[0_12px_32px_#00000080] hover:bg-white"
            onClick={openPostPlay}
          >
            More like this
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
      ) : null}

      {panel === 'episodes' && currentSeason ? (
        <>
          <div className="absolute inset-0 bg-black/40" onClick={() => setPanel(null)} />
          <aside className={`absolute bottom-0 right-0 flex w-[440px] max-w-full flex-col border-l border-[#1C1C21] bg-[#0B0B0Df5] backdrop-blur-md ${windowButtons ? 'top-16 border-t' : 'top-0'}`}>
            <div className="flex items-center gap-3 border-b border-[#1C1C21] px-6 py-6">
              <div>
                <div className="font-display text-[22px] font-medium">{currentSeason.title || `Season ${currentSeason.seasonNumber}`}</div>
                <div className="font-mono text-xs text-text-3">{currentSeason.episodes.length} episodes</div>
              </div>
              <button type="button" className="ml-auto flex h-10 w-10 items-center justify-center rounded-full text-xl text-text-2 hover:bg-surface-2 hover:text-[#F2F0EB]" onClick={() => setPanel(null)}>×</button>
            </div>
            <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-6 pt-2">
              {currentSeason.episodes.map((episode) => {
                const file = episode.files[0];
                const playing = file?.id === fileId;
                const ratio = episode.playback.durationSeconds
                  ? episode.playback.positionSeconds / episode.playback.durationSeconds
                  : 0;
                return (
                  <button
                    type="button"
                    key={episode.id}
                    className="grid grid-cols-[144px_minmax(0,1fr)] items-center gap-3.5 rounded-[10px] p-2.5 text-left hover:bg-surface-1"
                    style={{ background: playing ? '#1C1C21' : 'transparent' }}
                    onClick={() => { if (file) playFile(file.id); }}
                  >
                    <div className="relative aspect-video overflow-hidden rounded-md outline outline-1 outline-offset-[-1px] outline-white/10" style={{ background: episode.stillUrl ? '#141417' : posterTone(episode.title) }}>
                      {episode.stillUrl ? <img src={artSized(episode.stillUrl, 240)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" /> : null}
                      {ratio > 0 && ratio < 1 ? (
                        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/40">
                          <div className="h-full bg-accent" style={{ width: `${Math.round(ratio * 100)}%` }} />
                        </div>
                      ) : null}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-text-3">E{episode.episodeNumber}</span>
                        {playing ? <span className="rounded bg-accent px-1.5 py-px font-mono text-[10px] font-medium text-accent-on">PLAYING</span> : null}
                        {episode.playback.watched ? <span className="text-xs text-success">✓</span> : null}
                      </div>
                      <div className="truncate text-sm font-medium">{episode.title}</div>
                      <div className="font-mono text-[11px] text-text-3">
                        {file?.duration ? runtimeLabel(Math.max(1, Math.round(file.duration / 60))) : ''}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        </>
      ) : null}

        </>
      ) : null}

      {postPlay ? (
        <PostPlayScreen
          finishedTag={ppFinishedTag}
          finishedLabel={ppFinishedLabel}
          onBack={exitPlayer}
          onReplay={replay}
          kicker={ppKicker}
          title={ppTitle}
          meta={ppMeta}
          synopsis={ppSynopsis}
          imageUrl={ppImage}
          playLabel={ppPlayLabel}
          secondaryLabel={ppSecondary}
          onSecondary={ppOnSecondary}
          onPlay={playNext}
          counting={counting}
          countLeft={ppCount}
          autoplayOn={autoplayOn}
          autoplayLabel={apLabel}
          autoplaySub={apSub}
          onToggleAutoplay={toggleAutoplay}
          rowTitle={ppRowTitle}
          rows={ppRows}
          posters={isMovie}
        />
      ) : null}

      {toast && !mini ? (
        <div className="pointer-events-none absolute left-1/2 top-[calc(50%-96px)] z-50 -translate-x-1/2 -translate-y-1/2 rounded-[10px] bg-[#0B0B0Dcc] px-5 py-3.5 font-mono text-base">{toast}</div>
      ) : null}

      {/* Desktop apps: minimise / maximise / close. Inside the shell (not in the layout) so they
          share its stacking context: the player's menus (PLAYER_MENU, z-[70]) can then open over
          them. Last in the shell: its no-drag area has to come after the title-bar drag strip. */}
      {/* Without the controls (after the video, or while they've faded), the window buttons stay reachable. */}
      {!mini && (postPlay || !chromeVisible) ? <WindowControls overVideo floating /> : null}

      {mini ? (
        <>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/0 to-black/0" />
          <div className={`pointer-events-none absolute inset-0 bg-black/35 transition-opacity duration-150 ${dockHover ? 'opacity-100' : 'opacity-0'}`} />
          <div className={`absolute inset-x-2 top-2 flex gap-1 transition-opacity duration-150 ${dockHover ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
            <button
              type="button"
              title="Back to player (Esc)"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0B0B0D99] text-[#F2F0EB] hover:bg-[#0B0B0D]"
              onClick={(event) => { event.stopPropagation(); expand(); }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
            </button>
            <button
              type="button"
              title="Stop"
              className="ml-auto flex h-9 w-9 items-center justify-center rounded-full bg-[#0B0B0D99] text-[#F2F0EB] hover:bg-[#0B0B0D]"
              onClick={(event) => { event.stopPropagation(); stopFromDock(); }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-[3px] flex items-center gap-3 pb-2 pl-3.5 pr-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-semibold">{heading}</span>
              <span className="truncate font-mono text-[11px] text-[#D6D3CC]">{[info?.subtitle, timeLabel(shown)].filter(Boolean).join(' · ')}</span>
            </div>
            <button
              type="button"
              title={showPause ? 'Pause (Space)' : 'Play (Space)'}
              disabled={waiting}
              className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F2F0EB] text-[#0B0B0D] hover:bg-white disabled:opacity-60"
              onClick={(event) => { event.stopPropagation(); togglePlay(); }}
            >
              {showPause ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5" aria-hidden><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
              )}
            </button>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
            <div className="h-full bg-accent" style={{ width: `${playedPct}%` }} />
          </div>
        </>
      ) : null}
    </div>
  );
};
