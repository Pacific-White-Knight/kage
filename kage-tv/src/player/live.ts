import type { LiveTvStreamKind } from '@media-ninja/shared';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../app/session';
import { INativePlayerBridge } from '../platform';

/** The channel last watched (the guide's preview tile and its default row). */
let tuned: string | null = null;
export const lastTuned = () => tuned;
export const setLastTuned = (id: string) => { tuned = id; };

/** The player's Guide button: the cell the guide should land on when it opens next. */
let guideKey: string | null = null;
export const setGuideFocus = (key: string) => { guideKey = key; };
export const takeGuideFocus = () => {
  const key = guideKey;
  guideKey = null;
  return key;
};

export type LiveState = 'tuning' | 'playing' | 'error';

/** What the player's controls need from a live stream, whichever engine plays it. */
export interface ILiveController {
  state: LiveState;
  error: string;
  paused: boolean;
  /** This channel has shown a picture (tuning after that is buffering, over its last frame). */
  started: boolean;
  /** Seconds behind live (0: live). */
  behind: number;
  canBack: boolean;
  togglePause: () => void;
  play: () => void;
  pause: () => void;
  seekBy: (seconds: number) => void;
  goLive: () => void;
  retry: () => void;
  captionsFound: boolean;
  captionsOn: boolean;
  toggleCaptions: () => void;
}

/**
 * How a channel is played in a browser: `hls` its HLS playlist (hls.js), `ts` its MPEG-TS stream
 * (mpegts.js), `remux` the fallback: the stream repackaged as HLS by ffmpeg on the server.
 * Ported from web/src/components/live/useLiveStream.ts.
 */
type LiveMode = LiveTvStreamKind | 'remux';

const streamSrc = (channelId: string, mode: LiveMode) => api.liveStreamUrl(channelId, mode);
const NOT_ANSWERING = "The channel isn't answering right now.";
/** Pause / rewind kept by the browser (as the web player). */
export const REWIND_S = 5 * 60;
const AHEAD_S = 3 * 60;

export const useBrowserLive = (video: HTMLVideoElement | null, channelId: string | null, kind: LiveTvStreamKind, enabled: boolean): ILiveController => {
  const hlsRef = useRef<Hls | null>(null);
  const [state, setState] = useState<LiveState>('tuning');
  const [started, setStarted] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [captionsFound, setCaptionsFound] = useState(false);
  const [behind, setBehind] = useState(0);
  const [canBack, setCanBack] = useState(false);
  const [modes, setModes] = useState<Record<string, LiveMode>>({});
  const mode: LiveMode = (channelId && modes[channelId]) || kind;

  useEffect(() => {
    if (!video || !enabled) return undefined;
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
    };
  }, [video, enabled]);

  useEffect(() => {
    if (!video || !channelId || !enabled) return undefined;
    setState('tuning');
    setStarted(false);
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
    const onPlaying = () => {
      setState('playing');
      setStarted(true);
    };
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
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: REWIND_S + 60,
          autoCleanupMinBackwardDuration: REWIND_S + 30,
        });
        ts = player;
        const reconnect = () => {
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
            switchTo('remux');
            return;
          }
          const code = detail === mpegts.ErrorDetails.NETWORK_STATUS_CODE_INVALID ? info?.code ?? 0 : 0;
          if (code === 409) switchTo('hls');
          else if (code) fail(NOT_ANSWERING);
          else reconnect();
        });
        player.on(mpegts.Events.LOADING_COMPLETE, reconnect);
        player.on(mpegts.Events.MEDIA_INFO, () => { reconnects = 0; });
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
  }, [video, channelId, mode, attempt, enabled]);

  useEffect(() => {
    if (!video || !enabled) return;
    const hls = hlsRef.current;
    if (hls && hls.subtitleTracks.length) {
      if (captionsOn && hls.subtitleTrack < 0) hls.subtitleTrack = 0;
      hls.subtitleDisplay = captionsOn;
      return;
    }
    Array.from(video.textTracks).forEach((track, index) => {
      track.mode = captionsOn && index === 0 ? 'showing' : 'hidden';
    });
  }, [video, captionsOn, captionsFound, enabled]);

  const liveEdge = useCallback(() => {
    if (!video) return null;
    const { buffered } = video;
    return hlsRef.current?.liveSyncPosition ?? (buffered.length ? buffered.end(buffered.length - 1) - 1 : null);
  }, [video]);

  useEffect(() => {
    setBehind(0);
    setCanBack(false);
    if (!video || !channelId || !enabled) return undefined;
    const update = () => {
      const edge = liveEdge();
      if (edge == null || !video.buffered.length) {
        setBehind(0);
        setCanBack(false);
        return;
      }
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
  }, [video, channelId, mode, attempt, liveEdge, enabled]);

  const goLive = useCallback(() => {
    if (!video) return;
    const edge = liveEdge();
    if (edge) video.currentTime = edge;
    void video.play().catch(() => undefined);
  }, [video, liveEdge]);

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

  return {
    state,
    started,
    error,
    paused,
    behind,
    canBack,
    captionsFound,
    captionsOn,
    toggleCaptions: () => setCaptionsOn((on) => !on),
    togglePause: () => {
      if (!video) return;
      if (video.paused) void video.play().catch(() => undefined);
      else video.pause();
    },
    play: () => { void video?.play().catch(() => undefined); },
    pause: () => video?.pause(),
    seekBy,
    goLive,
    retry: () => {
      if (channelId) setModes(({ [channelId]: _dropped, ...rest }) => rest);
      setAttempt((n) => n + 1);
    },
  };
};

/**
 * The desktop app: mpv plays the channel (HLS or MPEG-TS, either way) and keeps what it played in
 * its cache, so pausing and going back work there too. Live is estimated from mpv's clock.
 */
export const useNativeLive = (np: INativePlayerBridge | null, channelId: string | null, kind: LiveTvStreamKind): ILiveController => {
  const [state, setState] = useState<LiveState>('tuning');
  const [started, setStarted] = useState(false);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [pos, setPos] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const posRef = useRef(0);
  /** mpv time at live, and when (wall clock) it was. */
  const edgeRef = useRef<{ t: number; at: number } | null>(null);
  const pausedRef = useRef(false);
  const [, tick] = useState(0);

  useEffect(() => {
    if (!np || !channelId) return undefined;
    setState('tuning');
    setStarted(false);
    setError('');
    edgeRef.current = null;
    pausedRef.current = false;
    setPaused(false);
    // mpv keeps reporting the old channel's clock (and null) while it switches: playing only once
    // this channel has loaded and its clock runs, so the loader covers the old last frame.
    let loaded = false;
    const offs = [
      np.on('loaded', () => { loaded = true; }),
      np.on('time', (value) => {
        if (!loaded || typeof value !== 'number') return;
        const t = value;
        setStarted(true);
        posRef.current = t;
        setPos(t);
        if (!edgeRef.current) edgeRef.current = { t, at: Date.now() };
        setState('playing');
      }),
      np.on('paused', (value) => {
        pausedRef.current = Boolean(value);
        setPaused(Boolean(value));
      }),
      np.on('buffering', (value) => {
        if (!loaded) return;
        setState((prev) => (prev === 'error' ? prev : value ? 'tuning' : 'playing'));
      }),
      np.on('error', (value) => {
        setState('error');
        setError(String(value || NOT_ANSWERING));
      }),
      np.on('ended', () => {
        setState('error');
        setError('The channel stopped. Try again.');
      }),
    ];
    void np.load({ url: api.liveStreamUrl(channelId, kind === 'ts' ? 'ts' : 'hls') });
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      offs.forEach((off) => off());
      window.clearInterval(timer);
      void np.stop();
    };
  }, [np, channelId, kind, attempt]);

  const edgeNow = () => {
    const e = edgeRef.current;
    return e ? e.t + (Date.now() - e.at) / 1000 : posRef.current;
  };
  const raw = edgeNow() - pos;
  const behind = raw > 6 ? Math.round(raw) : 0;

  return {
    state,
    started,
    error,
    paused,
    behind,
    canBack: pos > 2,
    captionsFound: false,
    captionsOn: false,
    toggleCaptions: () => undefined,
    togglePause: () => { void (pausedRef.current ? np?.play() : np?.pause()); },
    play: () => { void np?.play(); },
    pause: () => { void np?.pause(); },
    seekBy: (seconds) => {
      const target = Math.min(edgeNow(), Math.max(0, posRef.current + seconds, edgeNow() - REWIND_S));
      void np?.seek(target);
    },
    goLive: () => setAttempt((n) => n + 1),
    retry: () => setAttempt((n) => n + 1),
  };
};
