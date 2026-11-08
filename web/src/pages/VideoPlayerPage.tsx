import { PointerEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Hls from 'hls.js';
import { getJson, putJson } from '../api';
import { NinjaEqLoader } from '../components/NinjaEqLoader';
import { PlayerSwitch } from '../components/PlayerSwitch';
import { IPostPlayRow, PostPlayScreen } from '../components/PostPlayScreen';
import {
  audioLabel, audioTrackLabel, audioTrackSub, codecLabel, posterTone, preferredFileId,
  qualityFromHeight, qualityMeta, runtimeLabel, similarByGenre, timeLabel,
} from '../lib/format';
import { IAudioTrack, IEpisode, IMediaFile, IMediaSegment, IMovieCard, ISeriesCard } from '../types';
import { artSized } from '../lib/art';

interface IPlaybackSession {
  mode: 'direct' | 'hls';
  url: string;
  duration?: number | null;
  startSeconds?: number;
  file: IMediaFile;
  segments?: IMediaSegment[];
  title?: string | null;
  subtitle?: string | null;
  seriesId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  nextFileId?: string | null;
  nextTitle?: string | null;
  quality?: string;
  qualities?: { id: string; label: string; sub: string }[];
  audioTracks?: IAudioTrack[];
  audioIndex?: number;
  sessionId?: string;
}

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

const remoteProfile = () => {
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return 'browser';
  if (host.startsWith('100.')) return 'remote';
  return 'browser';
};

const hevcSupported = () => {
  if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported) return false;
  return MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"')
    || MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"');
};

const titleFromFile = (file: IMediaFile) => file.basename.replace(/\.[^.]+$/, '');

const inBuffered = (video: HTMLVideoElement, local: number) => {
  const ranges = video.buffered;
  for (let i = 0; i < ranges.length; i += 1) {
    if (local >= ranges.start(i) && local <= ranges.end(i) - 0.15) return true;
  }
  return false;
};

const bufferedAhead = (video: HTMLVideoElement) => {
  const time = video.currentTime;
  const ranges = video.buffered;
  for (let i = 0; i < ranges.length; i += 1) {
    if (time + 0.05 >= ranges.start(i) && time <= ranges.end(i)) return ranges.end(i) - time;
  }
  return ranges.length ? Math.max(0, ranges.end(0) - ranges.start(0)) : 0;
};

const AP_EP_KEY = 'mn-autoplay-episode';
const AP_SUGGEST_KEY = 'mn-autoplay-suggestions';
const COUNT_S = 10;
const CREDITS_FALLBACK = 25;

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

const fileHasAudio = (file: IMediaFile) => Array.isArray(file.audioCodecs) && file.audioCodecs.length > 0;

const audioBytes = (video: HTMLVideoElement) => {
  const bytes = (video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
  return typeof bytes === 'number' ? bytes : null;
};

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
  children,
}: {
  title: string;
  onClick: () => void;
  active?: boolean;
  wide?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    onClick={(event) => { event.stopPropagation(); onClick(); }}
    className={`flex items-center justify-center rounded-full text-[#F2F0EB] hover:bg-white/[0.12] disabled:hover:bg-transparent ${wide ? 'h-11 gap-2 pl-2.5 pr-3.5 text-sm font-medium' : 'h-11 w-11'} ${active ? 'bg-white/[0.12]' : ''}`}
  >
    {children}
  </button>
);

export const VideoPlayerPage = () => {
  const { fileId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const freezeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const volRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const startRef = useRef(0);
  const hideTimer = useRef<number>(0);
  const volTimer = useRef<number>(0);
  const lastSaved = useRef(0);
  const waitingRef = useRef(true);
  const seekToken = useRef(0);
  const mutedRef = useRef(false);
  const urlStart = Math.max(0, Number(params.get('start')) || 0);
  const [seekStart, setSeekStart] = useState(urlStart);
  const currentRef = useRef(0);
  const [info, setInfo] = useState<IPlaybackSession | null>(null);
  const [series, setSeries] = useState<ISeriesCard | null>(null);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(true);
  const [stalled, setStalled] = useState(false);
  const [hasFreeze, setHasFreeze] = useState(false);
  const freezeCapture = () => {
    const video = videoRef.current;
    const canvas = freezeCanvasRef.current;
    if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    try {
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      setHasFreeze(true);
    } catch {
      /* tainted frame */
    }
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
  const [qualityId, setQualityId] = useState(() => (remoteProfile() === 'remote' ? '720' : 'original'));
  const [audioIndex, setAudioIndex] = useState(0);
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
  }, [fileId, urlStart]);

  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    const query = new URLSearchParams({
      profile: remoteProfile(),
      hevc: hevcSupported() ? '1' : '0',
      start: String(Math.floor(seekStart)),
      quality: qualityId,
      audio: String(audioIndex),
    });
    waitingSet(true);
    setError('');
    void getJson<IPlaybackSession>(`/api/playback/${fileId}?${query}`).then((data) => {
      if (cancelled) return;
      startRef.current = data.startSeconds || 0;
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
  }, [fileId, seekStart, qualityId, audioIndex]);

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
    const video = videoRef.current;
    if (!video || !info) return;
    waitingSet(true);
    video.pause();
    hlsRef.current?.destroy();
    hlsRef.current = null;
    let frags = 0;
    let audioBuffered = false;
    let rewound = false;
    let revealed = false;
    const wantAudio = fileHasAudio(info.file);
    const audioBytes0 = audioBytes(video);
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      window.clearTimeout(readyTimer);
      video.playbackRate = speed;
      waitingSet(false);
      video.muted = mutedRef.current;
      void video.play().catch(() => undefined);
    };
    const readyTimer = window.setTimeout(() => { reveal(); }, 12000);
    const tryShow = () => {
      if (revealed) return;
      if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
      if (info.mode === 'hls' && frags < 1) return;
      if (bufferedAhead(video) < 0.75) return;
      if (wantAudio && info.mode === 'hls' && !audioBuffered) return;
      const decoded = audioBytes(video);
      if (wantAudio && decoded !== null && audioBytes0 !== null && decoded <= audioBytes0) {
        if (video.paused) void video.play().catch(() => undefined);
        return;
      }
      if (info.mode === 'hls' && !rewound && video.currentTime > 0.2) {
        rewound = true;
        video.pause();
        video.currentTime = 0;
        return;
      }
      reveal();
    };
    const onProgress = () => { tryShow(); };
    video.addEventListener('canplay', onProgress);
    video.addEventListener('canplaythrough', onProgress);
    video.addEventListener('loadeddata', onProgress);
    video.addEventListener('progress', onProgress);
    video.addEventListener('playing', onProgress);
    video.addEventListener('timeupdate', onProgress);
    video.addEventListener('seeked', onProgress);
    if (info.mode === 'hls' && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startPosition: 0,
        maxLiveSyncPlaybackRate: 1,
        xhrSetup: (xhr) => { xhr.withCredentials = true; },
      });
      hls.on(Hls.Events.BUFFER_APPENDED, (_event, data) => {
        if (data.type === 'audio' || data.type === 'audiovideo') audioBuffered = true;
        tryShow();
      });
      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        frags += 1;
        tryShow();
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        waitingSet(false);
        setError(data.details || 'Playback error');
      });
      hls.loadSource(info.url);
      hls.attachMedia(video);
      hlsRef.current = hls;
    } else {
      video.src = info.url;
    }
    return () => {
      window.clearTimeout(readyTimer);
      video.removeEventListener('canplay', onProgress);
      video.removeEventListener('canplaythrough', onProgress);
      video.removeEventListener('loadeddata', onProgress);
      video.removeEventListener('progress', onProgress);
      video.removeEventListener('playing', onProgress);
      video.removeEventListener('timeupdate', onProgress);
      video.removeEventListener('seeked', onProgress);
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [info]);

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

  const itemKind = info?.file.movieId ? 'movie' : info?.file.episodeId ? 'episode' : 'track';
  const itemId = info?.file.movieId || info?.file.episodeId || info?.file.trackId || '';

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
    const video = videoRef.current;
    if (!video) return;
    const local = target - startRef.current;
    const hls = hlsRef.current;
    const vod = Boolean(hls?.levels?.[0]?.details && !hls.levels[0].details.live);
    const inSession = info.mode === 'direct'
      || (local >= 0 && (inBuffered(video, local) || (vod && local < (video.duration || 0) - 0.5)));
    if (inSession) {
      const token = seekToken.current + 1;
      seekToken.current = token;
      const resume = !video.paused && !waitingRef.current;
      video.pause();
      currentRef.current = target;
      setCurrent(target);
      const playhead = info.mode === 'direct' ? target : local;
      let finished = false;
      const onSeeked = () => {
        if (finished || token !== seekToken.current) return;
        finished = true;
        video.removeEventListener('seeked', onSeeked);
        if (resume) void video.play().catch(() => undefined);
      };
      if (Math.abs(video.currentTime - playhead) < 0.04) {
        onSeeked();
        return;
      }
      video.addEventListener('seeked', onSeeked);
      video.currentTime = playhead;
      if (!video.seeking) onSeeked();
      return;
    }
    seekToken.current += 1;
    video.pause();
    startRef.current = Math.floor(target);
    currentRef.current = target;
    setCurrent(target);
    waitingSet(true);
    setSeekStart(Math.floor(target));
  };

  const togglePlay = () => {
    if (waitingRef.current) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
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
    const video = videoRef.current;
    if (video) {
      video.volume = value;
      video.muted = value === 0;
    }
  };

  const speedSet = (value: number) => {
    setSpeed(value);
    if (videoRef.current) videoRef.current.playbackRate = value;
  };

  const exitPlayer = () => {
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

  const qualitySet = (id: string) => {
    if (id === qualityId) return;
    setQualityId(id);
    setSeekStart(Math.floor(currentRef.current));
  };

  const audioSet = (index: number) => {
    if (index === audioIndex) return;
    setAudioIndex(index);
    setSeekStart(Math.floor(currentRef.current));
  };

  const barTime = (event: PointerEvent<HTMLDivElement>) => ratioAt(event, barRef.current) * (duration || 0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      const key = event.key.toLowerCase();
      if (event.code === 'Space' || key === 'k') { event.preventDefault(); if (!postPlay) togglePlay(); }
      if (event.key === 'ArrowRight') seekTo(currentRef.current + 30, '+30s');
      if (event.key === 'ArrowLeft') seekTo(currentRef.current - 10, '−10s');
      if (key === 'f') toggleFullscreen();
      if (key === 'm' && videoRef.current) videoRef.current.muted = !videoRef.current.muted;
      if (key === 'c') setPanel((value) => (value === 'tracks' ? null : 'tracks'));
      if (key === 'n' && info?.nextFileId) playFile(info.nextFileId);
      if (event.key === 'Escape') {
        if (panel) { setPanel(null); return; }
        if (document.fullscreenElement) { void document.exitFullscreen(); return; }
        exitPlayer();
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
  const inIntro = Boolean(intro && shown >= intro.startSeconds && shown < intro.endSeconds);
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
  const chromeVisible = chromeOn || paused || waiting || Boolean(panel) || hover !== null || volOpen;
  const showPause = waiting || !paused;
  const heading = info?.title || (info ? titleFromFile(info.file) : 'Loading');
  const sourceQuality = qualityFromHeight(info?.file.height);
  const qualityOpts = info?.qualities?.length ? info.qualities : qualityFallback(info?.file);
  const selectedQuality = qualityOpts.find((row) => row.id === qualityId) || qualityOpts[0];
  const volPct = `${(muted ? 0 : volume) * 100}%`;
  const hoverPct = hover ?? (duration ? shown / duration : 0);
  const hoverLeft = `clamp(100px, ${(hoverPct * 100).toFixed(2)}%, calc(100% - 100px))`;
  const chapterMarks = [intro?.startSeconds, intro?.endSeconds, credits?.startSeconds]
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
    postPlayRef.current = true;
    setPostPlay(true);
    setPpCount(COUNT_S);
    setPanel(null);
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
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
  }, [duration, itemId, itemKind]);

  const replay = () => {
    postPlayRef.current = false;
    setPostPlay(false);
    setUpNextDismissed(false);
    setPpCount(COUNT_S);
    const video = videoRef.current;
    seekTo(0);
    if (video) {
      const play = () => { void video.play().catch(() => undefined); };
      video.addEventListener('seeked', play, { once: true });
      if (!video.seeking) play();
    }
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
    void getJson<IMovieCard[]>(`/api/movies/${movieId}/similar`).then((rows) => {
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
    void getJson<ISeriesCard[]>('/api/series').then((rows) => {
      if (cancelled) return;
      const picks = similarByGenre(series, rows, 8);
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
    ppKicker = `BECAUSE YOU WATCHED ${(info?.title || heading).toUpperCase()}`;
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
      meta: row.year ? String(row.year) : '',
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

  const optionRow = (label: string, sub: string, selected: boolean, onPick: () => void) => (
    <button
      type="button"
      key={label + sub}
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
      className={`fixed inset-0 z-50 bg-black text-[#F2F0EB] outline-none ${postPlay || chromeVisible ? 'cursor-default' : 'cursor-none'}`}
      tabIndex={0}
      onMouseMove={showChrome}
    >
      <video
        ref={videoRef}
        className={`h-full w-full bg-black object-contain ${waiting ? 'opacity-0' : 'opacity-100'}`}
        playsInline
        muted={waiting || muted}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onVolumeChange={(event) => {
          if (waitingRef.current) return;
          setVolume(event.currentTarget.volume);
          setMuted(event.currentTarget.muted);
        }}
        onWaiting={() => { if (!waitingRef.current) setStalled(true); }}
        onPlaying={() => setStalled(false)}
        onTimeUpdate={(event) => {
          if (waitingRef.current) return;
          const el = event.currentTarget;
          const abs = startRef.current + el.currentTime;
          currentRef.current = abs;
          setCurrent(abs);
          const buffered = el.buffered.length ? el.buffered.end(el.buffered.length - 1) : el.duration || 0;
          setReadyEnd(startRef.current + (Number.isFinite(buffered) ? buffered : 0));
          saveProgress(abs);
          if (duration && abs >= duration - 0.35) openPostPlay();
        }}
        onEnded={openPostPlay}
      />
      <canvas
        ref={freezeCanvasRef}
        className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${waiting && hasFreeze ? 'opacity-100' : 'opacity-0'}`}
      />
      {!postPlay ? (
        <div className="absolute inset-0" onClick={togglePlay} />
      ) : null}

      {waiting || stalled ? (
        <div className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 ${waiting && hasFreeze ? 'bg-black/40' : waiting ? 'bg-black' : 'bg-black/35'}`}>
          <NinjaEqLoader size={88} />
          <span className="font-mono text-xs tracking-[0.06em] text-text-2">BUFFERING</span>
        </div>
      ) : null}
      {error ? <p className="absolute inset-x-0 top-24 z-10 px-8 text-center text-red-400">{error}</p> : null}

      <div className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${!postPlay && chromeVisible ? 'opacity-100' : 'opacity-0'}`}>
        <div className="absolute inset-x-0 top-0 h-[180px] bg-gradient-to-b from-black/80 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[260px] bg-gradient-to-t from-black/90 to-transparent" />

        <div className={`mn-player-top absolute inset-x-0 top-0 flex items-start gap-4 px-8 pt-6 ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}>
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
            {info?.subtitle ? <div className="mt-1 text-sm text-[#D6D3CC]">{info.subtitle}</div> : null}
          </div>
        </div>

        {inIntro && intro ? (
          <button
            type="button"
            className={`absolute bottom-[150px] right-8 flex h-12 items-center gap-2.5 rounded-lg bg-[#F2F0EB] px-[22px] text-[15px] font-semibold text-[#0B0B0D] shadow-[0_12px_32px_#00000080] hover:bg-white ${!postPlay && chromeVisible ? 'pointer-events-auto' : ''}`}
            onClick={() => seekTo(intro.endSeconds)}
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
              {chapterMarks.map((mark) => (
                <div key={mark} className="absolute inset-y-0 w-[3px] bg-black/70" style={{ left: `${mark}%` }} />
              ))}
              <div className="absolute inset-y-0 left-0 rounded-[3px] bg-accent" style={{ width: `${playedPct}%` }} />
              <div
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_0_4px_#E8BC5A33] transition-transform duration-100"
                style={{ left: `${playedPct}%`, transform: `translate(-50%, -50%) scale(${hover !== null ? 1 : 0})` }}
              />
            </div>
          </div>

          <div className="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              title="Back 10s (←)"
              className="relative flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/[0.12]"
              onClick={() => seekTo(current - 10, '−10s')}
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
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
              )}
            </button>
            <button
              type="button"
              title="Forward 30s (→)"
              className="relative flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/[0.12]"
              onClick={() => seekTo(current + 30, '+30s')}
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
                  <div className="absolute bottom-11 left-1/2 z-10 -translate-x-1/2 pb-2">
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
                  onClick={() => {
                    if (videoRef.current) videoRef.current.muted = !videoRef.current.muted;
                  }}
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
              <IconBtn title="Audio & subtitles (C)" active={panel === 'tracks'} onClick={() => setPanel((value) => (value === 'tracks' ? null : 'tracks'))}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 12h4M13 12h4M7 15.5h7" /></svg>
              </IconBtn>
              <IconBtn title="Quality & speed" active={panel === 'settings'} onClick={() => setPanel((value) => (value === 'settings' ? null : 'settings'))}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
              </IconBtn>
              <IconBtn title="Fullscreen (F)" onClick={toggleFullscreen}>
                {fullscreen ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M20 15v5h-5" /></svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
                )}
              </IconBtn>

              {panel === 'tracks' ? (
                <div className="absolute bottom-[60px] right-0 grid w-[440px] grid-cols-2 gap-1 rounded-xl border border-line bg-[#141417f2] p-2 shadow-[0_20px_50px_#000000b3] backdrop-blur-md">
                  <div className="flex flex-col gap-0.5">
                    <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Audio</div>
                    {audioTracks.length
                      ? audioTracks.map((track) => optionRow(
                        audioTrackLabel(track),
                        audioTrackSub(track),
                        track.index === audioIndex,
                        () => audioSet(track.index),
                      ))
                      : optionRow('Audio', 'None', true, () => undefined)}
                  </div>
                  <div className="flex flex-col gap-0.5 border-l border-line pl-1">
                    <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Subtitles</div>
                    {optionRow('Off', '', true, () => undefined)}
                  </div>
                </div>
              ) : null}

              {panel === 'settings' ? (
                <div className="absolute bottom-[60px] right-0 w-[440px] overflow-hidden rounded-xl border border-line bg-[#141417f2] shadow-[0_20px_50px_#000000b3] backdrop-blur-md">
                  <div className="grid grid-cols-2 gap-1 p-2">
                    <div className="flex flex-col gap-0.5">
                      <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Quality</div>
                      {qualityOpts.map((row) => optionRow(row.label, row.sub, row.id === qualityId, () => qualitySet(row.id)))}
                    </div>
                    <div className="flex flex-col gap-0.5 border-l border-line pl-1">
                      <div className="px-3 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Speed</div>
                      {SPEEDS.map((value, index) => optionRow(SPEED_LABELS[index], '', speed === value, () => speedSet(value)))}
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
          <aside className="absolute inset-y-0 right-0 flex w-[440px] max-w-full flex-col border-l border-[#1C1C21] bg-[#0B0B0Df5] backdrop-blur-md">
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

      {toast ? (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-[10px] bg-[#0B0B0Dcc] px-5 py-3.5 font-mono text-base">{toast}</div>
      ) : null}
    </div>
  );
};
