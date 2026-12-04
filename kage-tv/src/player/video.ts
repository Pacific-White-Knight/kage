import type { IAudioTrack, IVideoPlayback } from '@media-ninja/shared';
import Hls from 'hls.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../app/session';
import { useSettings } from '../app/settings';
import { INativePlayerBridge } from '../platform';

/**
 * A library file (movie, episode, recording) in the player, by whichever engine this device has:
 * the desktop app's mpv (always the original file, local path when it's on this PC; tracks from
 * mpv) or a <video> element (the server's `browser` profile: direct play, else HLS from the start
 * point, so the HLS timeline starts mid-file and seeking past what it has asks for a new session).
 */

export interface ITrackOption {
  id: number;
  label: string;
  sub: string;
  selected: boolean;
}

export interface IFileController {
  ready: boolean;
  error: string;
  paused: boolean;
  buffering: boolean;
  /** Seconds in the file. */
  position: number;
  duration: number;
  buffered: number;
  session: IVideoPlayback | null;
  audio: ITrackOption[];
  subs: ITrackOption[];
  /** Why there are no subtitle choices (browser). */
  subsNote: string;
  togglePause: () => void;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  seekBy: (seconds: number) => void;
  setAudio: (id: number) => void;
  setSub: (id: number | null) => void;
  retry: () => void;
}

interface IMpvTrack {
  id: number;
  type: 'video' | 'audio' | 'sub';
  title?: string;
  lang?: string;
  codec?: string;
  forced?: boolean;
  external?: boolean;
  selected?: boolean;
  'demux-channel-count'?: number;
}

const LANGS: Record<string, string> = {
  en: 'English', eng: 'English', fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German',
  es: 'Spanish', spa: 'Spanish', it: 'Italian', ita: 'Italian', ja: 'Japanese', jpn: 'Japanese', pt: 'Portuguese', por: 'Portuguese',
  nl: 'Dutch', dut: 'Dutch', nld: 'Dutch', ru: 'Russian', rus: 'Russian', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  ko: 'Korean', kor: 'Korean', sv: 'Swedish', swe: 'Swedish', fa: 'Persian', per: 'Persian', fas: 'Persian', ar: 'Arabic', ara: 'Arabic',
};
export const langName = (lang?: string | null) => {
  if (!lang) return '';
  return LANGS[lang.toLowerCase().split(/[-_]/)[0]] || lang;
};

const mpvOption = (t: IMpvTrack): ITrackOption => {
  const name = langName(t.lang);
  return {
    id: t.id,
    label: name || t.title || `Track ${t.id}`,
    sub: [name && t.title && t.title !== name ? t.title : '', t.forced ? 'Forced' : '', t.codec ? t.codec.toUpperCase() : '', t.external ? 'External' : ''].filter(Boolean).join(' · '),
    selected: Boolean(t.selected),
  };
};

const serverAudioOption = (t: IAudioTrack, selected: boolean): ITrackOption => ({
  id: t.index,
  label: langName(t.language) || t.title || `Track ${t.index + 1}`,
  sub: [t.title && t.title !== langName(t.language) ? t.title : '', t.codec.toUpperCase(), t.channelLayout].filter(Boolean).join(' · '),
  selected,
});

const hevcSupported = () => {
  if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported) return false;
  return MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"') || MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"');
};

export const useFilePlayer = (
  np: INativePlayerBridge | null,
  video: HTMLVideoElement | null,
  fileId: string,
  start: number,
  onEnded: () => void,
): IFileController => {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [position, setPosition] = useState(start);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [session, setSession] = useState<IVideoPlayback | null>(null);
  const [mpvTracks, setMpvTracks] = useState<IMpvTrack[]>([]);
  const [attempt, setAttempt] = useState(0);
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const posRef = useRef(start);
  const durRef = useRef(0);

  // ---- mpv ----
  useEffect(() => {
    if (!np) return undefined;
    let cancelled = false;
    let readyTimer = 0;
    // mpv keeps reporting the previous file's clock (and null) while it switches: not ready until
    // this file has loaded and its clock runs, so the loader covers the old last frame.
    let loaded = false;
    setReady(false);
    setError('');
    const offs = [
      np.on('loaded', () => {
        loaded = true;
        window.clearTimeout(readyTimer);
        readyTimer = window.setTimeout(() => { if (!cancelled) setReady(true); }, 400);
      }),
      np.on('time', (value) => {
        if (!loaded || typeof value !== 'number') return;
        posRef.current = value;
        setPosition(value);
        setReady(true);
      }),
      np.on('duration', (value) => {
        const d = typeof value === 'number' ? value : 0;
        if (d > 0) {
          durRef.current = d;
          setDuration(d);
          setBuffered(d);
        }
      }),
      np.on('paused', (value) => setPaused(Boolean(value))),
      np.on('buffering', (value) => setBuffering(Boolean(value))),
      np.on('ended', () => endedRef.current()),
      np.on('error', (value) => setError(String(value || 'Playback error'))),
      np.on('tracks', (value) => setMpvTracks(Array.isArray(value) ? value as IMpvTrack[] : [])),
    ];
    api.videoPlayback(fileId, { startSeconds: start }).then((s) => {
      if (cancelled) return;
      setSession(s);
      const d = s.duration || s.file.duration || 0;
      durRef.current = d;
      setDuration(d);
      setBuffered(d);
      void np.load({ path: s.file.path || undefined, url: api.absolute(s.url), startSeconds: start });
      setPaused(false);
    }).catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't start playback");
    });
    return () => {
      cancelled = true;
      window.clearTimeout(readyTimer);
      offs.forEach((off) => off());
      void np.stop();
    };
    // start is the first position only; later seeks go to mpv.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [np, fileId, attempt]);

  // ---- <video> ----
  const hlsRef = useRef<Hls | null>(null);
  const offsetRef = useRef(0);
  const sessionToken = useRef(0);
  const audioIndexRef = useRef(0);
  const restartTimer = useRef(0);
  const targetRef = useRef<number | null>(null);

  const attach = useCallback((s: IVideoPlayback, at: number) => {
    if (!video) return;
    hlsRef.current?.destroy();
    hlsRef.current = null;
    video.pause();
    offsetRef.current = s.mode === 'hls' ? s.startSeconds : 0;
    const url = api.absolute(s.url);
    if (s.mode === 'hls' && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, startPosition: 0 });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else setError(data.details || 'Playback error');
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      hlsRef.current = hls;
    } else {
      video.src = url;
      if (s.mode === 'direct' && at > 0) video.addEventListener('loadedmetadata', () => { video.currentTime = at; }, { once: true });
    }
    void video.play().catch(() => undefined);
  }, [video]);

  const startSession = useCallback(async (at: number) => {
    const token = (sessionToken.current += 1);
    setReady(false);
    setError('');
    const quality = useSettings.getState().quality;
    try {
      const s = await api.videoPlayback(fileId, {
        startSeconds: at,
        browser: { hevc: hevcSupported() },
        quality: quality === 'original' ? undefined : quality,
        audioIndex: audioIndexRef.current || undefined,
      });
      if (token !== sessionToken.current) return;
      targetRef.current = null;
      setSession(s);
      const d = s.duration || s.file.duration || 0;
      durRef.current = d;
      setDuration(d);
      posRef.current = at;
      setPosition(at);
      attach(s, at);
    } catch (err) {
      if (token === sessionToken.current) setError(err instanceof Error ? err.message : "Couldn't start playback");
    }
  }, [fileId, attach]);

  useEffect(() => {
    if (np || !video) return undefined;
    const onTime = () => {
      const t = offsetRef.current + video.currentTime;
      posRef.current = t;
      if (targetRef.current == null) setPosition(t);
      const b = video.buffered;
      if (b.length) setBuffered(offsetRef.current + b.end(b.length - 1));
    };
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => {
      setBuffering(false);
      setReady(true);
    };
    const onEnded = () => endedRef.current();
    const onError = () => {
      if (!hlsRef.current && video.error) setError(video.error.message || "This file can't play here");
    };
    const events: Array<[string, () => void]> = [['timeupdate', onTime], ['play', onPlay], ['pause', onPause], ['waiting', onWaiting], ['playing', onPlaying], ['canplay', onPlaying], ['ended', onEnded], ['error', onError]];
    events.forEach(([name, fn]) => video.addEventListener(name, fn));
    void startSession(start);
    return () => {
      events.forEach(([name, fn]) => video.removeEventListener(name, fn));
      window.clearTimeout(restartTimer.current);
      sessionToken.current += 1;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [np, video, fileId, attempt]);

  /** Can the current <video> session reach `t` (file seconds) without a new one? */
  const reachable = (t: number) => {
    if (!video || !session) return false;
    if (session.mode === 'direct') return true;
    const local = t - offsetRef.current;
    if (local < 0) return false;
    const r = video.seekable;
    return r.length > 0 && local >= r.start(0) && local <= r.end(r.length - 1) - 1;
  };

  const seekTo = (raw: number) => {
    const t = Math.max(0, Math.min((durRef.current || raw + 1) - 1, raw));
    if (np) {
      posRef.current = t;
      setPosition(t);
      void np.seek(t);
      return;
    }
    if (!video) return;
    if (reachable(t)) {
      targetRef.current = null;
      window.clearTimeout(restartTimer.current);
      video.currentTime = t - offsetRef.current;
      setPosition(t);
      return;
    }
    // Past what this session has: wait for the presses to stop, then start one there.
    targetRef.current = t;
    setPosition(t);
    window.clearTimeout(restartTimer.current);
    restartTimer.current = window.setTimeout(() => { void startSession(t); }, 700);
  };

  const audio = np
    ? mpvTracks.filter((t) => t.type === 'audio').map(mpvOption)
    : (session?.audioTracks ?? []).map((t) => serverAudioOption(t, t.index === (session?.audioIndex ?? 0)));
  const subs = np ? mpvTracks.filter((t) => t.type === 'sub').map(mpvOption) : [];

  return {
    ready,
    error,
    paused,
    buffering,
    position,
    duration,
    buffered,
    session,
    audio,
    subs,
    subsNote: np ? '' : "Subtitles show in the desktop app's Big Picture mode; the browser can't show them yet.",
    togglePause: () => {
      if (np) void (paused ? np.play() : np.pause());
      else if (video) {
        if (video.paused) void video.play().catch(() => undefined);
        else video.pause();
      }
    },
    play: () => { if (np) void np.play(); else void video?.play().catch(() => undefined); },
    pause: () => { if (np) void np.pause(); else video?.pause(); },
    seekTo,
    seekBy: (d) => seekTo((targetRef.current ?? posRef.current) + d),
    setAudio: (id) => {
      if (np) {
        void np.setAudioTrack(id);
        return;
      }
      if (id === (session?.audioIndex ?? 0)) return;
      audioIndexRef.current = id;
      void startSession(posRef.current);
    },
    setSub: (id) => { if (np) void np.setSubtitleTrack(id); },
    retry: () => setAttempt((n) => n + 1),
  };
};
