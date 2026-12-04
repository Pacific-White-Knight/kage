import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveTvStreamKind } from '../../types';

export type LiveState = 'idle' | 'tuning' | 'playing' | 'error';

/**
 * How a channel is played: `hls` its HLS playlist (hls.js), `ts` its MPEG-TS stream as it comes
 * (mpegts.js), `remux` the fallback: the stream repackaged as HLS by ffmpeg on the server.
 */
type LiveMode = LiveTvStreamKind | 'remux';

const streamSrc = (channelId: string, mode: LiveMode) => {
  const base = `/api/livetv/channels/${encodeURIComponent(channelId)}`;
  return mode === 'hls' ? `${base}/stream.m3u8` : mode === 'ts' ? `${base}/stream.ts` : `${base}/remux/index.m3u8`;
};

const NOT_ANSWERING = "The channel isn't answering right now.";

/**
 * Pause / rewind (a few minutes, kept by the browser): this much stays buffered behind the
 * picture, and HLS keeps loading this far ahead while paused, so a pause of a few minutes resumes
 * where it stopped. Further back would outgrow the browser's media buffer (about 150 MB).
 */
export const REWIND_S = 5 * 60;
const AHEAD_S = 3 * 60;

/** The Live player's volume (0..1), kept between visits. */
const VOLUME_KEY = 'mn.livetv.volume';
const volumeSaved = () => {
  const saved = window.localStorage.getItem(VOLUME_KEY);
  const value = saved === null ? NaN : Number(saved);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.7;
};

/**
 * Plays a channel in `video`, with what the Live page's controls need: paused / muted, subtitles,
 * and a way back to the live edge. `kind` is the server's word on how the channel streams; when
 * the stream says otherwise the player switches, and an MPEG-TS stream the browser can't take
 * falls back to the server's ffmpeg copy.
 */
export const useLiveStream = (video: HTMLVideoElement | null, channelId: string | null, kind: LiveTvStreamKind) => {
  const hlsRef = useRef<Hls | null>(null);
  const [state, setState] = useState<LiveState>('idle');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolumeShown] = useState(volumeSaved);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [captionsFound, setCaptionsFound] = useState(false);
  /** Seconds behind the live edge (0: live), and how far back can still be gone. */
  const [behind, setBehind] = useState(0);
  const [canBack, setCanBack] = useState(false);
  /** Channels that turned out to need another way than their `kind` (this visit). */
  const [modes, setModes] = useState<Record<string, LiveMode>>({});
  const mode: LiveMode = (channelId && modes[channelId]) || kind;

  useEffect(() => {
    if (!video) return undefined;
    video.volume = volumeSaved();
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    const onVolume = () => {
      setMuted(video.muted);
      setVolumeShown(video.volume);
      window.localStorage.setItem(VOLUME_KEY, String(video.volume));
    };
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('volumechange', onVolume);
    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('volumechange', onVolume);
    };
  }, [video]);

  useEffect(() => {
    if (!video || !channelId) {
      setState('idle');
      return undefined;
    }
    setState('tuning');
    setError('');
    setCaptionsFound(false);
    const src = streamSrc(channelId, mode);
    const switchTo = (next: LiveMode) => setModes((prev) => ({ ...prev, [channelId]: next }));
    const fail = (message: string) => {
      setState('error');
      setError(message);
    };
    const play = () => {
      void video.play().catch(() => {
        // Autoplay with sound refused: start muted rather than not at all.
        video.muted = true;
        void video.play().catch(() => undefined);
      });
    };
    const onPlaying = () => setState('playing');
    const onWaiting = () => setState((prev) => (prev === 'error' ? prev : 'tuning'));
    const tracks = video.textTracks;
    const onTracks = () => setCaptionsFound((hlsRef.current?.subtitleTracks.length ?? 0) > 0 || tracks.length > 0);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    tracks.addEventListener('addtrack', onTracks);
    let hls: Hls | null = null;
    let ts: mpegts.Player | null = null;

    if (mode === 'ts') {
      if (!mpegts.getFeatureList().mseLivePlayback) {
        switchTo('remux');
      } else {
        let reconnects = 0;
        const player = mpegts.createPlayer({ type: 'mpegts', isLive: true, url: src }, {
          enableWorker: false,
          lazyLoad: false,
          // What's behind the picture is kept for rewinding (REWIND_S), the rest let go.
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: REWIND_S + 60,
          autoCleanupMinBackwardDuration: REWIND_S + 30,
        });
        ts = player;
        const reconnect = () => {
          // The provider dropped the stream: join it again, then let ffmpeg (which reconnects itself) try.
          if (reconnects >= 2) {
            switchTo('remux');
            return;
          }
          reconnects += 1;
          player.unload();
          player.load();
          play();
        };
        player.on(mpegts.Events.ERROR, (type: string, detail: string, info?: { code?: number }) => {
          if (type !== mpegts.ErrorTypes.NETWORK_ERROR) {
            // The browser can't decode it (or MSE gave up): the server's copy has AAC audio and fresh timestamps.
            switchTo('remux');
            return;
          }
          const code = detail === mpegts.ErrorDetails.NETWORK_STATUS_CODE_INVALID ? info?.code ?? 0 : 0;
          if (code === 409) switchTo('hls');
          else if (code) fail(NOT_ANSWERING);
          else reconnect();
        });
        player.on(mpegts.Events.LOADING_COMPLETE, reconnect);
        player.on(mpegts.Events.MEDIA_INFO, () => {
          reconnects = 0;
        });
        player.attachMediaElement(video);
        player.load();
        play();
      }
    } else if (Hls.isSupported()) {
      let mediaRetries = 0;
      let networkRetries = 0;
      const player = new Hls({
        liveSyncDurationCount: 3,
        backBufferLength: REWIND_S + 30,
        maxBufferLength: AHEAD_S,
        maxMaxBufferLength: AHEAD_S,
        manifestLoadingMaxRetry: 1,
        // ffmpeg needs a moment to write its first segments.
        manifestLoadingTimeOut: mode === 'remux' ? 30_000 : 10_000,
      });
      hls = player;
      hlsRef.current = player;
      player.on(Hls.Events.MANIFEST_PARSED, play);
      player.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, onTracks);
      player.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          player.recoverMediaError();
          return;
        }
        const code = data.response?.code ?? 0;
        if (mode === 'hls' && code === 415) {
          switchTo('ts');
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2 && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR) {
          networkRetries += 1;
          player.startLoad();
          return;
        }
        fail(code === 503
          ? 'The server is busy converting other channels. Try again in a moment.'
          : code === 502 || data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR || data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT
            ? NOT_ANSWERING
            : "Couldn't play this channel.");
      });
      player.loadSource(src);
      player.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      // Safari plays HLS itself; an MPEG-TS channel goes through the server's copy.
      video.src = mode === 'hls' ? src : streamSrc(channelId, 'remux');
      play();
    } else {
      fail("This browser can't play live TV.");
    }
    return () => {
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      tracks.removeEventListener('addtrack', onTracks);
      hls?.destroy();
      hlsRef.current = null;
      if (ts) {
        ts.unload();
        ts.detachMediaElement();
        ts.destroy();
      }
      video.removeAttribute('src');
      video.load();
    };
  }, [video, channelId, mode, attempt]);

  // Subtitles: the stream's own subtitle tracks (hls.js), else captions carried in the video.
  useEffect(() => {
    if (!video) return;
    const hls = hlsRef.current;
    if (hls && hls.subtitleTracks.length) {
      if (captionsOn && hls.subtitleTrack < 0) hls.subtitleTrack = 0;
      hls.subtitleDisplay = captionsOn;
      return;
    }
    Array.from(video.textTracks).forEach((track, index) => {
      track.mode = captionsOn && index === 0 ? 'showing' : 'hidden';
    });
  }, [video, captionsOn, captionsFound]);

  /** Where live is in the video's timeline: hls.js knows; an MPEG-TS stream's is the end of what's buffered. */
  const liveEdge = useCallback(() => {
    if (!video) return null;
    const { buffered } = video;
    return hlsRef.current?.liveSyncPosition ?? (buffered.length ? buffered.end(buffered.length - 1) - 1 : null);
  }, [video]);

  // How far behind live the picture is (paused, or rewound), checked every second.
  useEffect(() => {
    setBehind(0);
    setCanBack(false);
    if (!video || !channelId) return undefined;
    const update = () => {
      const edge = liveEdge();
      if (edge == null || !video.buffered.length) {
        setBehind(0);
        setCanBack(false);
        return;
      }
      // Live wobbles by up to a segment as the playlist refreshes: that much still counts as live.
      const segment = hlsRef.current?.levels[Math.max(0, hlsRef.current.currentLevel)]?.details?.targetduration ?? 4;
      const raw = edge - video.currentTime;
      setBehind(raw > segment + 1 ? Math.round(raw) : 0);
      setCanBack(video.currentTime - video.buffered.start(0) > 2 && raw < REWIND_S - 2);
    };
    update();
    const timer = window.setInterval(update, 1000);
    video.addEventListener('seeked', update);
    return () => {
      window.clearInterval(timer);
      video.removeEventListener('seeked', update);
    };
  }, [video, channelId, mode, attempt, liveEdge]);

  const goLive = useCallback(() => {
    if (!video) return;
    const edge = liveEdge();
    if (edge) video.currentTime = edge;
    void video.play().catch(() => undefined);
  }, [video, liveEdge]);

  /** Back (negative) or forward, within what's buffered and never past live. */
  const seekBy = useCallback((seconds: number) => {
    if (!video || !video.buffered.length) return;
    const edge = liveEdge();
    if (edge == null) return;
    const earliest = Math.max(video.buffered.start(0) + 0.5, edge - REWIND_S);
    const target = Math.min(edge, Math.max(earliest, video.currentTime + seconds));
    video.currentTime = target;
    if (target >= edge - 0.5) void video.play().catch(() => undefined);
    setBehind(Math.max(0, Math.round(edge - target)));
  }, [video, liveEdge]);

  const togglePause = useCallback(() => {
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }, [video]);

  const toggleMute = useCallback(() => {
    if (video) video.muted = !video.muted;
  }, [video]);

  /** 0..1; setting it unmutes. */
  const setVolume = useCallback((value: number) => {
    if (!video) return;
    video.volume = Math.min(1, Math.max(0, value));
    video.muted = false;
  }, [video]);

  return {
    state,
    error,
    paused,
    muted,
    volume,
    setVolume,
    captionsOn,
    captionsFound,
    retry: () => {
      // From the start: the channel's own way first.
      if (channelId) setModes(({ [channelId]: _dropped, ...rest }) => rest);
      setAttempt((n) => n + 1);
    },
    goLive,
    seekBy,
    behind,
    canBack,
    togglePause,
    toggleMute,
    toggleCaptions: () => setCaptionsOn((on) => !on),
  };
};
