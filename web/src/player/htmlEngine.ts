import Hls from 'hls.js';
import { IEngineHandlers, ILoadOptions, IPlaybackSession, IPlayerEngine } from './engine';

/** Browser / Electron: a <video> element, direct play or the server's HLS (hls.js). */

export const remoteProfile = () => {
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

const fileHasAudio = (session: IPlaybackSession) => Array.isArray(session.file.audioCodecs) && session.file.audioCodecs.length > 0;

const audioBytes = (video: HTMLVideoElement) => {
  const bytes = (video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
  return typeof bytes === 'number' ? bytes : null;
};

export const createHtmlEngine = (handlers: IEngineHandlers): IPlayerEngine => {
  let video: HTMLVideoElement | null = null;
  let hls: Hls | null = null;
  let seekToken = 0;
  let loadCleanup: (() => void) | null = null;

  const listeners: Record<string, () => void> = {
    play: () => handlers.onPlayState(false),
    pause: () => handlers.onPlayState(true),
    volumechange: () => { if (video) handlers.onVolume(video.volume, video.muted); },
    waiting: () => handlers.onStall(true),
    playing: () => handlers.onStall(false),
    timeupdate: () => {
      if (!video) return;
      const buffered = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : video.duration || 0;
      handlers.onTime(video.currentTime, Number.isFinite(buffered) ? buffered : 0);
    },
    ended: () => handlers.onEnded(),
  };

  const videoRef = (el: HTMLVideoElement | null) => {
    if (video === el) return;
    if (video) for (const [name, fn] of Object.entries(listeners)) video.removeEventListener(name, fn);
    video = el;
    if (video) for (const [name, fn] of Object.entries(listeners)) video.addEventListener(name, fn);
  };

  const hlsDestroy = () => {
    hls?.destroy();
    hls = null;
  };

  const load = (session: IPlaybackSession, options: ILoadOptions) => {
    loadCleanup?.();
    const el = video;
    if (!el) return;
    el.pause();
    hlsDestroy();
    let frags = 0;
    let audioBuffered = false;
    let rewound = false;
    let revealed = false;
    const wantAudio = fileHasAudio(session);
    const audioBytes0 = audioBytes(el);
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      window.clearTimeout(readyTimer);
      el.playbackRate = options.rate;
      handlers.onReady();
      el.muted = options.muted();
      void el.play().catch(() => undefined);
    };
    const readyTimer = window.setTimeout(() => { reveal(); }, 12000);
    // Shown once there's real data ahead (and audio decoding, for files with audio), so the
    // page never shows a frozen first frame or plays silent video.
    const tryShow = () => {
      if (revealed) return;
      if (el.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
      if (session.mode === 'hls' && frags < 1) return;
      if (bufferedAhead(el) < 0.75) return;
      if (wantAudio && session.mode === 'hls' && !audioBuffered) return;
      const decoded = audioBytes(el);
      if (wantAudio && decoded !== null && audioBytes0 !== null && decoded <= audioBytes0) {
        if (el.paused) void el.play().catch(() => undefined);
        return;
      }
      if (session.mode === 'hls' && !rewound && el.currentTime > 0.2) {
        rewound = true;
        el.pause();
        el.currentTime = 0;
        return;
      }
      reveal();
    };
    const events = ['canplay', 'canplaythrough', 'loadeddata', 'progress', 'playing', 'timeupdate', 'seeked'];
    for (const name of events) el.addEventListener(name, tryShow);
    if (session.mode === 'hls' && Hls.isSupported()) {
      const next = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startPosition: 0,
        maxLiveSyncPlaybackRate: 1,
        xhrSetup: (xhr) => { xhr.withCredentials = true; },
      });
      next.on(Hls.Events.BUFFER_APPENDED, (_event, data) => {
        if (data.type === 'audio' || data.type === 'audiovideo') audioBuffered = true;
        tryShow();
      });
      next.on(Hls.Events.FRAG_BUFFERED, () => {
        frags += 1;
        tryShow();
      });
      next.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          next.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          next.recoverMediaError();
          return;
        }
        handlers.onError(data.details || 'Playback error');
      });
      next.loadSource(session.url);
      next.attachMedia(el);
      hls = next;
    } else {
      el.src = session.url;
    }
    loadCleanup = () => {
      window.clearTimeout(readyTimer);
      for (const name of events) el.removeEventListener(name, tryShow);
      hlsDestroy();
      loadCleanup = null;
    };
  };

  return {
    native: false,
    videoRef,
    sessionQuery: () => ({ profile: remoteProfile(), hevc: hevcSupported() ? '1' : '0' }),
    timelineStart: (session) => session.startSeconds || 0,
    load,
    unload: () => loadCleanup?.(),
    get paused() { return video ? video.paused : true; },
    get muted() { return video ? video.muted : false; },
    play: () => { if (video) void video.play().catch(() => undefined); },
    pause: () => video?.pause(),
    canSeekInSession: (session, local) => {
      if (session.mode === 'direct') return true;
      if (!video || local < 0) return false;
      const vod = Boolean(hls?.levels?.[0]?.details && !hls.levels[0].details.live);
      return inBuffered(video, local) || (vod && local < (video.duration || 0) - 0.5);
    },
    seek: (playhead) => {
      const el = video;
      if (!el) return;
      const token = seekToken + 1;
      seekToken = token;
      const resume = !el.paused && !handlers.isWaiting();
      el.pause();
      let finished = false;
      const onSeeked = () => {
        if (finished || token !== seekToken) return;
        finished = true;
        el.removeEventListener('seeked', onSeeked);
        if (resume) void el.play().catch(() => undefined);
      };
      if (Math.abs(el.currentTime - playhead) < 0.04) {
        onSeeked();
        return;
      }
      el.addEventListener('seeked', onSeeked);
      el.currentTime = playhead;
      if (!el.seeking) onSeeked();
    },
    stopForRestart: () => {
      seekToken += 1;
      video?.pause();
    },
    setVolume: (volume) => {
      if (!video) return;
      video.volume = volume;
    },
    setMuted: (muted) => {
      if (video) video.muted = muted;
    },
    setRate: (rate) => {
      if (video) video.playbackRate = rate;
    },
    setAudioTrack: () => false,
    setSubtitle: () => undefined,
    freezeFrame: (canvas) => {
      if (!video || video.readyState < 2 || !video.videoWidth) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      try {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return true;
      } catch {
        return false; // tainted frame
      }
    },
    // Element listeners follow the <video> ref (React detaches it on unmount), not start/destroy:
    // StrictMode's test unmount doesn't re-run ref callbacks, so detaching here would lose them.
    start: () => undefined,
    destroy: () => {
      loadCleanup?.();
    },
  };
};
