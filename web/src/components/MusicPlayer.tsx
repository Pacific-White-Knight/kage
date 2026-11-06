import { useEffect, useRef } from 'react';
import { putJson } from '../api';
import { useMusic } from '../store/music';

const audioUrl = (trackId: string, quality: ReturnType<typeof useMusic.getState>['quality'], start = 0) => {
  if (quality === 'original') {
    return start > 0 ? `/api/audio/${trackId}?start=${start}` : `/api/audio/${trackId}`;
  }
  const params = new URLSearchParams({ bitrate: String(quality) });
  if (start > 0) params.set('start', String(start));
  return `/api/audio/${trackId}?${params.toString()}`;
};

export const MusicPlayer = () => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const restartingRef = useRef(false);
  const queue = useMusic((s) => s.queue);
  const index = useMusic((s) => s.index);
  const playing = useMusic((s) => s.playing);
  const quality = useMusic((s) => s.quality);
  const next = useMusic((s) => s.next);
  const prev = useMusic((s) => s.prev);
  const setPlaying = useMusic((s) => s.setPlaying);
  const setQuality = useMusic((s) => s.setQuality);
  const current = queue[index];

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !current) return;
    el.src = audioUrl(current.track.id, quality);
    if (playing) void el.play().catch(() => undefined);
    // track/quality only — play/pause is handled in the next effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.track.id, quality]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) void el.play().catch(() => undefined);
    else el.pause();
  }, [playing]);

  useEffect(() => {
    if (!current || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.track.title,
      artist: current.album.artistName,
      album: current.album.title,
      artwork: current.album.coverUrl ? [{ src: current.album.coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
    navigator.mediaSession.setActionHandler('play', () => setPlaying(true));
    navigator.mediaSession.setActionHandler('pause', () => setPlaying(false));
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
    navigator.mediaSession.setActionHandler('previoustrack', () => prev());
  }, [current, next, prev, setPlaying]);

  if (!current) return null;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-line bg-[#141417ee] px-4 py-3 backdrop-blur">
      <audio
        ref={audioRef}
        onEnded={() => next()}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => {
          const el = event.currentTarget;
          if (!current || !el.duration) return;
          if (Math.floor(el.currentTime) % 5 !== 0) return;
          void putJson('/api/progress', {
            itemKind: 'track',
            itemId: current.track.id,
            positionSeconds: el.currentTime,
            durationSeconds: el.duration,
          });
        }}
        onSeeked={(event) => {
          const el = event.currentTarget;
          if (quality === 'original') return;
          if (restartingRef.current) {
            restartingRef.current = false;
            return;
          }
          restartingRef.current = true;
          el.src = audioUrl(current.track.id, quality, el.currentTime);
          void el.play();
        }}
      />
      <div className="mx-auto flex max-w-[1440px] items-center gap-4 px-6">
        {current.album.coverUrl ? (
          <img src={current.album.coverUrl} alt="" className="art-edge h-12 w-12 rounded object-cover" />
        ) : <div className="art-edge h-12 w-12 rounded bg-surface-3" />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{current.track.title}</div>
          <div className="truncate text-xs text-text-3">{current.album.artistName} · {current.album.title}</div>
        </div>
        <button type="button" onClick={prev} className="text-text-2 hover:text-text-1">Prev</button>
        <button type="button" onClick={() => setPlaying(!playing)} className="rounded-full bg-accent px-4 py-1.5 text-sm font-semibold text-accent-on">
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" onClick={next} className="text-text-2 hover:text-text-1">Next</button>
        <select
          className="rounded border border-line bg-surface-2 px-2 py-1 text-xs"
          value={String(quality)}
          onChange={(event) => {
            const value = event.target.value;
            setQuality(value === 'original' ? 'original' : Number(value) as 128 | 192 | 256 | 320);
          }}
        >
          <option value="original">Original</option>
          <option value="320">320 kbps</option>
          <option value="256">256 kbps</option>
          <option value="192">192 kbps</option>
          <option value="128">128 kbps</option>
        </select>
      </div>
    </div>
  );
};
