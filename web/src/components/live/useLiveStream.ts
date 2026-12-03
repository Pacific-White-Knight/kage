import Hls from 'hls.js';
import { useCallback, useEffect, useRef, useState } from 'react';

export type LiveState = 'idle' | 'tuning' | 'playing' | 'error';

/**
 * Plays a channel's relayed HLS stream in `video` (hls.js; Safari plays HLS itself), with what the
 * Live page's controls need: paused / muted, subtitles, and a way back to the live edge.
 */
export const useLiveStream = (video: HTMLVideoElement | null, channelId: string | null) => {
  const hlsRef = useRef<Hls | null>(null);
  const [state, setState] = useState<LiveState>('idle');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [captionsFound, setCaptionsFound] = useState(false);

  useEffect(() => {
    if (!video) return undefined;
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    const onVolume = () => setMuted(video.muted);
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
    const src = `/api/livetv/channels/${encodeURIComponent(channelId)}/stream.m3u8`;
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
    if (Hls.isSupported()) {
      let mediaRetries = 0;
      let networkRetries = 0;
      const player = new Hls({ liveSyncDurationCount: 3, backBufferLength: 90, manifestLoadingMaxRetry: 1 });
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
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && code !== 415 && networkRetries < 2 && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR) {
          networkRetries += 1;
          player.startLoad();
          return;
        }
        setState('error');
        setError(code === 415
          ? "This channel streams in a format the player can't use yet."
          : code === 502 || data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR
            ? "The channel isn't answering right now."
            : "Couldn't play this channel.");
      });
      player.loadSource(src);
      player.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      play();
    } else {
      setState('error');
      setError("This browser can't play live TV.");
    }
    return () => {
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      tracks.removeEventListener('addtrack', onTracks);
      hls?.destroy();
      hlsRef.current = null;
      video.removeAttribute('src');
      video.load();
    };
  }, [video, channelId, attempt]);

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

  const goLive = useCallback(() => {
    if (!video) return;
    const edge = hlsRef.current?.liveSyncPosition;
    if (edge) video.currentTime = edge;
    void video.play().catch(() => undefined);
  }, [video]);

  const togglePause = useCallback(() => {
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }, [video]);

  const toggleMute = useCallback(() => {
    if (video) video.muted = !video.muted;
  }, [video]);

  return {
    state,
    error,
    paused,
    muted,
    captionsOn,
    captionsFound,
    retry: () => setAttempt((n) => n + 1),
    goLive,
    togglePause,
    toggleMute,
    toggleCaptions: () => setCaptionsOn((on) => !on),
  };
};
