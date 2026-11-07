import { PointerEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Hls from 'hls.js';
import { getJson, putJson } from '../api';
import { NinjaEqLoader } from '../components/NinjaEqLoader';
import { audioLabel, audioTrackLabel, audioTrackSub, codecLabel, posterTone, qualityFromHeight, runtimeLabel, timeLabel } from '../lib/format';
import { IAudioTrack, IEpisode, IMediaFile, IMediaSegment, ISeriesCard } from '../types';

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
  playlistPath?: string;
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
    className={`flex items-center justify-center rounded-full text-[#F2F0EB] hover:bg-white/[0.12] disabled:hover:bg-transparent ${wide ? 'h-11 gap-2 px-3.5 pr-3.5 text-sm font-medium' : 'h-11 w-11'} ${active ? 'bg-white/[0.12]' : ''}`}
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
  const [speed, setSpeed] = useState(1);
  const [qualityId, setQualityId] = useState(() => (remoteProfile() === 'remote' ? '720' : 'original'));
  const [audioIndex, setAudioIndex] = useState(0);
  const desktop = Boolean(window.mediaNinja?.player);
  const [mpvOn, setMpvOn] = useState(false);
  const [mpvReady, setMpvReady] = useState(!desktop);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number>(0);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextLeft, setUpNextLeft] = useState(10);

  useEffect(() => {
    setSeekStart(urlStart);
    setPanel(null);
    setUpNextDismissed(false);
    setSeries(null);
    setHasFreeze(false);
    setAudioIndex(0);
  }, [fileId, urlStart]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void window.mediaNinja?.player.available().then((on) => {
      if (cancelled) return;
      setMpvOn(on);
      setMpvReady(true);
    }).catch(() => {
      if (cancelled) return;
      setMpvOn(false);
      setMpvReady(true);
    });
    return () => { cancelled = true; };
  }, [desktop]);

  useEffect(() => {
    if (!fileId || !mpvReady) return;
    let cancelled = false;
    const query = new URLSearchParams({
      profile: remoteProfile(),
      hevc: hevcSupported() ? '1' : '0',
      start: String(Math.floor(seekStart)),
      quality: qualityId,
      audio: String(audioIndex),
      native: mpvOn ? '1' : '0',
    });
    waitingSet(true);
    setError('');
    void getJson<IPlaybackSession>(`/api/playback/${fileId}?${query}`).then((data) => {
      if (cancelled) return;
      startRef.current = data.startSeconds || 0;
      currentRef.current = data.startSeconds || 0;
      setCurrent(data.startSeconds || 0);
      setDuration(data.duration || data.file.duration || 0);
      setReadyEnd(mpvOn && data.mode === 'direct' ? (data.duration || data.file.duration || 0) : (data.startSeconds || 0));
      setInfo(data);
    }).catch((err) => {
      if (cancelled) return;
      waitingSet(false);
      setError(err instanceof Error ? err.message : 'Playback failed');
    });
    return () => { cancelled = true; };
  }, [fileId, seekStart, qualityId, audioIndex, mpvReady, mpvOn]);

  useEffect(() => {
    if (!info?.seriesId) {
      setSeries(null);
      return;
    }
    let cancelled = false;
    void getJson<ISeriesCard>(`/api/series/${info.seriesId}`).then((data) => {
      if (!cancelled) setSeries(data);
    });
    return () => { cancelled = true; };
  }, [info?.seriesId]);

  useEffect(() => {
    if (!mpvOn || !info) return;
    const player = window.mediaNinja?.player;
    if (!player) return;
    const source = info.mode === 'direct' && info.file.path
      ? info.file.path
      : info.playlistPath;
    if (!source) {
      waitingSet(false);
      setError('No local file path for desktop playback');
      return;
    }
    let cancelled = false;
    waitingSet(true);
    void player.load({
      path: source,
      startSeconds: info.mode === 'direct' ? (info.startSeconds || 0) : 0,
      audioIndex: info.mode === 'direct' ? (info.audioIndex || 0) : 0,
    }).then(() => {
      if (!cancelled) waitingSet(false);
    }).catch((err) => {
      if (cancelled) return;
      waitingSet(false);
      setError(err instanceof Error ? err.message : 'mpv failed to start');
    });
    const offState = player.onState((state) => {
      if (cancelled) return;
      currentRef.current = info.mode === 'direct' ? state.time : startRef.current + state.time;
      setCurrent(currentRef.current);
      if (state.duration) setDuration(state.duration + (info.mode === 'direct' ? 0 : startRef.current));
      setPaused(state.paused);
      setVolume(state.volume);
      setMuted(state.muted);
      if (state.duration) setReadyEnd(info.mode === 'direct' ? state.duration : startRef.current + state.duration);
      if (state.buffering && !waitingRef.current) setStalled(true);
      else setStalled(false);
      if (state.ready && waitingRef.current && !state.buffering) waitingSet(false);
      saveProgress(currentRef.current);
    });
    const offFull = player.onFullscreen((on) => setFullscreen(on));
    return () => {
      cancelled = true;
      offState();
      offFull();
      void player.stop();
    };
  }, [mpvOn, info]);

  useEffect(() => {
    const video = videoRef.current;
    if (mpvOn || !video || !info) return;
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
  }, [info, mpvOn]);

  const showChrome = useCallback(() => {
    setChromeOn(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!paused && !panel) setChromeOn(false);
    }, 3000);
  }, [panel, paused]);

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

  const flash = (text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 700);
  };

  const seekTo = (absolute: number, label?: string) => {
    if (!info) return;
    const target = Math.min(Math.max(0, absolute), duration || absolute);
    if (label) flash(label);
    if (mpvOn) {
      if (info.mode === 'direct') {
        currentRef.current = target;
        setCurrent(target);
        void window.mediaNinja?.player.seek(target);
        return;
      }
      const local = target - startRef.current;
      if (local >= 0) {
        currentRef.current = target;
        setCurrent(target);
        void window.mediaNinja?.player.seek(local);
        return;
      }
      startRef.current = Math.floor(target);
      currentRef.current = target;
      setCurrent(target);
      waitingSet(true);
      setSeekStart(Math.floor(target));
      return;
    }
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
    if (panel) {
      setPanel(null);
      return;
    }
    if (waitingRef.current) return;
    if (mpvOn) {
      void window.mediaNinja?.player.toggle();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  const toggleFullscreen = () => {
    if (mpvOn) {
      void window.mediaNinja?.player.setFullscreen();
      return;
    }
    const shell = shellRef.current;
    if (!shell) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.requestFullscreen();
  };

  const volumeSet = (next: number) => {
    const value = Math.min(1, Math.max(0, next));
    setVolume(value);
    setMuted(value === 0);
    if (mpvOn) {
      void window.mediaNinja?.player.setVolume(value);
      return;
    }
    const video = videoRef.current;
    if (video) {
      video.volume = value;
      video.muted = value === 0;
    }
  };

  const speedSet = (value: number) => {
    setSpeed(value);
    if (mpvOn) {
      void window.mediaNinja?.player.setSpeed(value);
      return;
    }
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
    if (mpvOn && qualityId === 'original') {
      void window.mediaNinja?.player.setAudio(index);
      return;
    }
    setSeekStart(Math.floor(currentRef.current));
  };

  const barTime = (event: PointerEvent<HTMLDivElement>) => ratioAt(event, barRef.current) * (duration || 0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      const key = event.key.toLowerCase();
      if (event.code === 'Space' || key === 'k') { event.preventDefault(); togglePlay(); }
      if (event.key === 'ArrowRight') seekTo(currentRef.current + 30, '+30s');
      if (event.key === 'ArrowLeft') seekTo(currentRef.current - 10, '−10s');
      if (key === 'f') toggleFullscreen();
      if (key === 'm') {
        if (mpvOn) void window.mediaNinja?.player.setMuted(!mutedRef.current);
        else if (videoRef.current) videoRef.current.muted = !videoRef.current.muted;
      }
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
  const playedPct = duration ? (shown / duration) * 100 : 0;
  const readyPct = duration ? (readyEnd / duration) * 100 : 0;
  const readyLeft = duration ? (startRef.current / duration) * 100 : 0;
  const intro = info?.segments?.find((segment) => segment.kind === 'intro');
  const credits = info?.segments?.find((segment) => segment.kind === 'credits');
  const inIntro = Boolean(intro && shown >= intro.startSeconds && shown < intro.endSeconds);
  const inCredits = Boolean(credits && shown >= credits.startSeconds && shown < credits.endSeconds);
  const showUpNext = inCredits && Boolean(info?.nextFileId) && !upNextDismissed;
  const chromeVisible = chromeOn || paused || waiting || Boolean(panel) || hover !== null;
  const showPause = waiting || !paused;
  const heading = info?.title || (info ? titleFromFile(info.file) : 'Loading');
  const sourceQuality = qualityFromHeight(info?.file.height);
  const qualityOpts = info?.qualities?.length ? info.qualities : qualityFallback(info?.file);
  const selectedQuality = qualityOpts.find((row) => row.id === qualityId) || qualityOpts[0];
  const streamChip = info?.mode === 'direct' && qualityId === 'original'
    ? `DIRECT PLAY${sourceQuality ? ` · ${sourceQuality}` : ''}`
    : `CONVERTED · ${selectedQuality?.label || sourceQuality || 'H.264'}`;
  const volPct = `${(muted ? 0 : volume) * 100}%`;
  const hoverPct = hover ?? (duration ? shown / duration : 0);
  const hoverLeft = `clamp(100px, ${(hoverPct * 100).toFixed(2)}%, calc(100% - 100px))`;
  const chapterMarks = [intro?.startSeconds, intro?.endSeconds, credits?.startSeconds]
    .filter((value): value is number => typeof value === 'number' && duration > 0)
    .map((value) => (value / duration) * 100);
  const currentSeason = series?.seasons?.find((season) => season.seasonNumber === info?.seasonNumber)
    || series?.seasons?.[0];
  const nextEpisode: IEpisode | undefined = currentSeason?.episodes.find((episode) => episode.files[0]?.id === info?.nextFileId)
    || currentSeason?.episodes.find((episode) => (episode.episodeNumber || 0) === (info?.episodeNumber || 0) + 1);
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

  useEffect(() => {
    const nextId = info?.nextFileId;
    if (!showUpNext || !nextId) return;
    setUpNextLeft(10);
    const timer = window.setInterval(() => {
      setUpNextLeft((left) => {
        if (left <= 1) {
          window.clearInterval(timer);
          playFile(nextId);
          return 0;
        }
        return left - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [showUpNext, info?.nextFileId, navigate]);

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
      className={`fixed inset-0 z-50 text-[#F2F0EB] outline-none ${mpvOn ? 'bg-transparent' : 'bg-black'} ${chromeVisible ? 'cursor-default' : 'cursor-none'}`}
      tabIndex={0}
      onMouseMove={showChrome}
    >
      {mpvOn ? (
        <div
          className="absolute inset-0 bg-black/[0.01]"
          onClick={(event) => {
            event.stopPropagation();
            if (waitingRef.current) return;
            togglePlay();
          }}
        />
      ) : (
        <video
          ref={videoRef}
          className={`h-full w-full bg-black object-contain ${waiting ? 'opacity-0' : 'opacity-100'}`}
          playsInline
          muted={waiting || muted}
          onClick={(event) => {
            event.stopPropagation();
            if (waitingRef.current) return;
            togglePlay();
          }}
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
          }}
        />
      )}
      <canvas
        ref={freezeCanvasRef}
        className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${waiting && hasFreeze ? 'opacity-100' : 'opacity-0'}`}
      />

      {waiting || stalled ? (
        <div className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 ${waiting && hasFreeze ? 'bg-black/40' : waiting ? 'bg-black' : 'bg-black/35'}`}>
          <NinjaEqLoader size={88} />
          <span className="font-mono text-xs tracking-[0.06em] text-text-2">BUFFERING</span>
        </div>
      ) : null}
      {error ? <p className="absolute inset-x-0 top-24 z-10 px-8 text-center text-red-400">{error}</p> : null}

      <div className={`absolute inset-0 transition-opacity duration-300 ${chromeVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[180px] bg-gradient-to-b from-black/80 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[260px] bg-gradient-to-t from-black/90 to-transparent" />

        <div className="absolute inset-x-0 top-0 flex items-start gap-4 px-8 pt-6">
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
          {info ? (
            <div className="ml-auto pt-1.5">
              <span className="whitespace-nowrap rounded border border-white/20 px-2 py-0.5 font-mono text-[11px] tracking-wide text-[#D6D3CC]">{streamChip}</span>
            </div>
          ) : null}
        </div>

        {inIntro && intro ? (
          <button
            type="button"
            className="absolute bottom-[150px] right-8 flex h-12 items-center gap-2.5 rounded-lg bg-[#F2F0EB] px-[22px] text-[15px] font-semibold text-[#0B0B0D] shadow-[0_12px_32px_#00000080] hover:bg-white"
            onClick={() => seekTo(intro.endSeconds)}
          >
            Skip intro
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5l9 7-9 7zM16 5h3v14h-3z" /></svg>
          </button>
        ) : null}

        <div className="absolute inset-x-0 bottom-0 px-8 pb-6">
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
              title={waiting ? 'Starting playback' : showPause ? 'Pause (Space)' : 'Play (Space)'}
              disabled={waiting}
              className="flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/[0.12] disabled:hover:bg-transparent"
              onClick={togglePlay}
            >
              {showPause ? (
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              ) : (
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
              )}
            </button>
            <button
              type="button"
              title="Back 10s (←)"
              className="relative flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/[0.12]"
              onClick={() => seekTo(current - 10, '−10s')}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4v4h4" /></svg>
              <span className="absolute top-[17px] font-mono text-[8px] font-medium">10</span>
            </button>
            <button
              type="button"
              title="Forward 30s (→)"
              className="relative flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/[0.12]"
              onClick={() => seekTo(current + 30, '+30s')}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 12a8 8 0 1 1-2.5-5.8" /><path d="M20 4v4h-4" /></svg>
              <span className="absolute top-[17px] font-mono text-[8px] font-medium">30</span>
            </button>
            <div className="ml-2 flex items-center gap-1">
              <button
                type="button"
                title="Mute (M)"
                className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/[0.12]"
                onClick={() => {
                  if (mpvOn) void window.mediaNinja?.player.setMuted(!muted);
                  else if (videoRef.current) videoRef.current.muted = !videoRef.current.muted;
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
              <div
                ref={volRef}
                className="flex h-6 w-24 cursor-pointer items-center"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  volumeSet(ratioAt(event, volRef.current));
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                  volumeSet(ratioAt(event, volRef.current));
                }}
              >
                <div className="relative h-1 w-full rounded-sm bg-white/[0.18]">
                  <div className="absolute inset-y-0 left-0 rounded-sm bg-[#F2F0EB]" style={{ width: volPct }} />
                  <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F2F0EB]" style={{ left: volPct }} />
                </div>
              </div>
            </div>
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
            {nextEpisode?.stillUrl ? <img src={nextEpisode.stillUrl} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
            <span className="absolute left-3.5 top-3 font-mono text-[11px] tracking-[0.08em] text-accent">UP NEXT · {upNextLeft}s</span>
          </div>
          <div className="flex flex-col gap-3.5 p-4">
            <div>
              <div className="text-base font-semibold">{nextEpisode ? `E${nextEpisode.episodeNumber} — ${nextEpisode.title}` : info.nextTitle}</div>
              {nextEpisode?.files[0]?.duration ? (
                <div className="mt-1 font-mono text-xs text-text-3">{runtimeLabel(Math.max(1, Math.round((nextEpisode.files[0].duration || 0) / 60)))}</div>
              ) : null}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="relative flex h-11 flex-1 items-center justify-center overflow-hidden rounded-lg bg-accent text-sm font-semibold text-accent-on hover:bg-accent-hover"
                onClick={() => { if (info.nextFileId) playFile(info.nextFileId); }}
              >
                <div className="absolute inset-y-0 left-0 bg-black/15" style={{ width: `${(1 - upNextLeft / 10) * 100}%` }} />
                <span className="relative">▶ Play now</span>
              </button>
              <button
                type="button"
                className="h-11 rounded-lg bg-white/[0.12] px-4 text-sm font-medium hover:bg-white/[0.18]"
                onClick={() => setUpNextDismissed(true)}
              >
                Cancel
              </button>
            </div>
          </div>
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
                      {episode.stillUrl ? <img src={episode.stillUrl} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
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

      {toast ? (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[10px] bg-[#0B0B0Dcc] px-5 py-3.5 font-mono text-base">{toast}</div>
      ) : null}
    </div>
  );
};
