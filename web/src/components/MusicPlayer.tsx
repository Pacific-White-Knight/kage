import { MouseEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { putJson } from '../api';
import { posterTone, timeLabel } from '../lib/format';
import { AudioQuality, useMusic } from '../store/music';
import { EqBars } from './EqBars';

const QUAL: Array<{ id: AudioQuality; label: string; sub: string; chip: string }> = [
  { id: 'original', label: 'Original', sub: 'Source file · direct', chip: 'ORIGINAL' },
  { id: 320, label: 'High', sub: 'MP3 320 kbps · converted', chip: 'MP3 · 320' },
  { id: 128, label: 'Data saver', sub: 'AAC 128 kbps · converted', chip: 'AAC · 128' },
];

const audioUrl = (trackId: string, quality: AudioQuality, start = 0) => {
  if (quality === 'original') {
    return start > 0 ? `/api/audio/${trackId}?start=${start}` : `/api/audio/${trackId}`;
  }
  const params = new URLSearchParams({ bitrate: String(quality) });
  if (start > 0) params.set('start', String(start));
  return `/api/audio/${trackId}?${params.toString()}`;
};

const Heart = ({ on, size = 18 }: { on: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
  </svg>
);

const IconBtn = ({
  title,
  on,
  active,
  onClick,
  children,
}: {
  title: string;
  on?: boolean;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={title}
    className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-surface-2 hover:text-text-1"
    style={{ color: on ? '#E8BC5A' : '#A8A6A0', background: active ? '#1C1C21' : undefined }}
    onClick={onClick}
  >
    {children}
  </button>
);

export const MusicPlayer = () => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const navigate = useNavigate();
  const desktop = Boolean(window.mediaNinja);
  const queue = useMusic((s) => s.queue);
  const index = useMusic((s) => s.index);
  const playing = useMusic((s) => s.playing);
  const quality = useMusic((s) => s.quality);
  const shuffle = useMusic((s) => s.shuffle);
  const repeat = useMusic((s) => s.repeat);
  const volume = useMusic((s) => s.volume);
  const muted = useMusic((s) => s.muted);
  const expanded = useMusic((s) => s.expanded);
  const queueOpen = useMusic((s) => s.queueOpen);
  const liked = useMusic((s) => s.liked);
  const position = useMusic((s) => s.position);
  const duration = useMusic((s) => s.duration);
  const seekTo = useMusic((s) => s.seekTo);
  const toast = useMusic((s) => s.toast);
  const next = useMusic((s) => s.next);
  const prev = useMusic((s) => s.prev);
  const setPlaying = useMusic((s) => s.setPlaying);
  const setQuality = useMusic((s) => s.setQuality);
  const setShuffle = useMusic((s) => s.setShuffle);
  const cycleRepeat = useMusic((s) => s.cycleRepeat);
  const setVolume = useMusic((s) => s.setVolume);
  const setMuted = useMusic((s) => s.setMuted);
  const setExpanded = useMusic((s) => s.setExpanded);
  const setQueueOpen = useMusic((s) => s.setQueueOpen);
  const toggleLike = useMusic((s) => s.toggleLike);
  const setProgress = useMusic((s) => s.setProgress);
  const seek = useMusic((s) => s.seek);
  const consumeSeek = useMusic((s) => s.consumeSeek);
  const playQueueAt = useMusic((s) => s.playQueueAt);
  const clearUpNext = useMusic((s) => s.clearUpNext);
  const flash = useMusic((s) => s.flash);
  const current = queue[index];
  const [qualOpen, setQualOpen] = useState(false);
  const [volOpen, setVolOpen] = useState(false);
  const volT = useRef(0);
  const upNext = queue.slice(index + 1);
  const heart = Boolean(current && liked[current.track.id]);
  const codec = (current?.track.files?.[0]?.audioCodecs?.[0] || '').toUpperCase();

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !current) return;
    el.src = audioUrl(current.track.id, quality);
    if (playing) void el.play().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.track.id, quality]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) void el.play().catch(() => undefined);
    else el.pause();
  }, [playing]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
  }, [volume, muted]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || seekTo === null || !current) return;
    const native = el.seekable.length > 0 && Number.isFinite(el.duration) && el.duration > 0;
    if (native) {
      el.currentTime = seekTo;
      consumeSeek();
      return;
    }
    el.src = audioUrl(current.track.id, quality, seekTo);
    void el.play().catch(() => undefined);
    consumeSeek();
  }, [seekTo, consumeSeek, current, quality]);

  useEffect(() => {
    if (!current || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.track.title,
      artist: current.track.artistName || current.album.artistName,
      album: current.album.title,
      artwork: current.album.coverUrl ? [{ src: current.album.coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
    navigator.mediaSession.setActionHandler('play', () => setPlaying(true));
    navigator.mediaSession.setActionHandler('pause', () => setPlaying(false));
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
    navigator.mediaSession.setActionHandler('previoustrack', () => prev());
  }, [current, next, prev, setPlaying]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'Escape') {
        setExpanded(false);
        setQueueOpen(false);
        setQualOpen(false);
      }
      if (event.key === ' ' && current) {
        event.preventDefault();
        setPlaying(!playing);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, playing, setExpanded, setPlaying, setQueueOpen]);

  if (!current) return null;

  const lengthOf = (el: HTMLAudioElement | null) => {
    if (el && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    if (Number.isFinite(duration) && duration > 0) return duration;
    return current.track.duration || 0;
  };
  const length = lengthOf(audioRef.current);
  const pct = length > 0 ? Math.min(1, position / length) : 0;
  const openAlbum = () => {
    setExpanded(false);
    navigate(`/music/albums/${current.album.id}`);
  };
  const applySeek = (nextPos: number) => {
    const el = audioRef.current;
    if (!el) return;
    const total = lengthOf(el);
    const clamped = total > 0 ? Math.max(0, Math.min(total, nextPos)) : Math.max(0, nextPos);
    if (!Number.isFinite(clamped)) return;
    const native = el.seekable.length > 0 && Number.isFinite(el.duration) && el.duration > 0;
    if (native) {
      el.currentTime = clamped;
      setProgress(clamped, el.duration);
      return;
    }
    seek(clamped);
  };
  const seekAt = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const total = lengthOf(audioRef.current);
    if (!total) return;
    const box = event.currentTarget.getBoundingClientRect();
    applySeek(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * total);
  };
  const seekBar = (
    <button
      type="button"
      aria-label="Seek"
      className="relative flex h-3.5 min-w-0 flex-1 cursor-pointer items-center border-0 bg-transparent p-0"
      onClick={seekAt}
    >
      <div className="relative h-1 w-full rounded-sm bg-white/20">
        <div className="absolute inset-y-0 left-0 rounded-sm bg-accent" style={{ width: `${pct * 100}%` }} />
      </div>
    </button>
  );
  const volAt = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setVolume(Math.max(0, Math.min(1, (box.bottom - event.clientY) / box.height)));
    setMuted(false);
  };
  const volOn = muted ? 0 : volume;
  const qual = QUAL.find((row) => row.id === quality) || QUAL[0];
  const cover = (size: string, onClick?: () => void) => (
    <button
      type="button"
      title={onClick ? 'Now playing' : 'Go to album'}
      className={`${size} shrink-0 overflow-hidden rounded-md`}
      style={{ background: current.album.coverUrl ? '#141417' : posterTone(current.album.title) }}
      onClick={onClick || openAlbum}
    >
      {current.album.coverUrl ? <img src={current.album.coverUrl} alt="" className="art-edge h-full w-full object-cover" /> : null}
    </button>
  );

  const transport = (
    <div className="flex items-center justify-center gap-1.5">
      <IconBtn title="Shuffle" on={shuffle} onClick={() => { setShuffle(!shuffle); flash(shuffle ? 'Shuffle off' : 'Shuffle on'); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 7h3.5c2 0 3.2 1 4.3 2.7l2.4 4.6c1.1 1.7 2.3 2.7 4.3 2.7H21M3 17h3.5c1.2 0 2.1-.4 2.9-1.1M21 7h-3.5c-1.2 0-2.1.4-2.9 1.1M18 4l3 3-3 3M18 14l3 3-3 3" />
        </svg>
      </IconBtn>
      <button type="button" title="Previous" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-2" onClick={prev}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M19 5l-9 7 9 7zM5 5h3v14H5z" /></svg>
      </button>
      <button
        type="button"
        title={playing ? 'Pause (Space)' : 'Play (Space)'}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-text-1 text-bg hover:bg-white"
        onClick={() => setPlaying(!playing)}
      >
        {playing ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
        ) : (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5" aria-hidden><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
        )}
      </button>
      <button type="button" title="Next" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-2" onClick={() => next()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M5 5l9 7-9 7zM16 5h3v14h-3z" /></svg>
      </button>
      <button
        type="button"
        title={repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
        className="relative flex h-10 w-10 items-center justify-center rounded-full hover:bg-surface-2"
        style={{ color: repeat === 'off' ? '#A8A6A0' : '#E8BC5A' }}
        onClick={cycleRepeat}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" />
        </svg>
        {repeat === 'one' ? <span className="absolute right-1.5 top-1.5 rounded bg-accent px-[3px] font-mono text-[9px] font-medium leading-3 text-accent-on">1</span> : null}
      </button>
    </div>
  );

  const queueList = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-baseline gap-2.5 border-b border-line px-[18px] pb-3 pt-4">
        <span className="font-display text-lg font-medium">Queue</span>
        <span className="font-mono text-xs text-text-3">{upNext.length} {upNext.length === 1 ? 'track' : 'tracks'}</span>
        {upNext.length ? (
          <button type="button" className="ml-auto text-[13px] text-accent" onClick={clearUpNext}>Clear</button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <div className="px-2.5 py-1.5 font-mono text-[11px] tracking-[0.08em] text-text-3">NOW PLAYING</div>
        <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg bg-white/[0.06] px-2.5 py-2">
          <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded" style={{ background: current.album.coverUrl ? '#141417' : posterTone(current.album.title) }}>
            {current.album.coverUrl ? <img src={current.album.coverUrl} alt="" className="h-full w-full object-cover" /> : <EqBars size={14} playing={playing} />}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-accent">{current.track.title}</div>
            <div className="truncate text-xs text-text-2">{current.track.artistName || current.album.artistName}</div>
          </div>
          <span className="font-mono text-xs text-text-3">{duration ? timeLabel(duration) : ''}</span>
        </div>
        {upNext.length ? <div className="px-2.5 pb-1.5 pt-3.5 font-mono text-[11px] tracking-[0.08em] text-text-3">UP NEXT</div> : null}
        {upNext.map((item, offset) => (
          <button
            key={`${item.track.id}-${index + 1 + offset}`}
            type="button"
            className="grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06]"
            onClick={() => playQueueAt(index + 1 + offset)}
          >
            <div className="h-10 w-10 overflow-hidden rounded" style={{ background: item.album.coverUrl ? '#141417' : posterTone(item.album.title) }}>
              {item.album.coverUrl ? <img src={item.album.coverUrl} alt="" className="h-full w-full object-cover" /> : null}
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm">{item.track.title}</div>
              <div className="truncate text-xs text-text-3">{item.track.artistName || item.album.artistName}</div>
            </div>
            <span className="font-mono text-xs text-text-3">{item.track.duration ? timeLabel(item.track.duration) : ''}</span>
          </button>
        ))}
        {!upNext.length ? (
          <div className="px-4 py-6 text-center text-sm leading-relaxed text-text-3">
            {repeat === 'all' ? 'Queue will repeat from the start.' : 'Nothing queued. Playback stops after this track.'}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <audio
        ref={audioRef}
        preload="metadata"
        onEnded={() => next(true)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (current.track.duration || 0);
          if (total) setProgress(el.currentTime, total);
        }}
        onTimeUpdate={(event) => {
          const el = event.currentTarget;
          const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (current.track.duration || 0);
          if (!total) return;
          setProgress(el.currentTime, total);
          if (Math.floor(el.currentTime) % 5 !== 0) return;
          void putJson('/api/progress', {
            itemKind: 'track',
            itemId: current.track.id,
            positionSeconds: el.currentTime,
            durationSeconds: total,
          });
        }}
      />

      <div className="mn-no-drag fixed inset-x-0 bottom-0 z-30 border-t border-surface-2 bg-[#0B0B0Df2] backdrop-blur-[16px]">
        <div className="mx-auto grid h-[88px] max-w-[1440px] grid-cols-[minmax(0,1fr)_minmax(280px,680px)_minmax(0,1fr)] items-center gap-6 px-10">
          <div className="flex min-w-0 items-center gap-3.5">
            {cover('h-[52px] w-[52px]', () => setExpanded(true))}
            <div className="flex min-w-0 flex-col gap-0.5">
              <button type="button" className="truncate text-left text-[15px] font-semibold text-text-1" onClick={openAlbum}>{current.track.title}</button>
              <button type="button" className="truncate text-left text-[13px] text-text-2 hover:text-text-1" onClick={openAlbum}>
                {current.track.artistName || current.album.artistName} · {current.album.title}
              </button>
            </div>
            <IconBtn title={heart ? 'Remove from liked' : 'Like'} on={heart} onClick={() => toggleLike(current.track.id)}>
              <Heart on={heart} />
            </IconBtn>
          </div>

          <div className="flex min-w-0 flex-col items-stretch gap-0.5">
            {transport}
            <div className="flex items-center gap-2.5 font-mono text-[11px] text-text-3">
              <span className="w-[34px] text-right">{timeLabel(position)}</span>
              {seekBar}
              <span className="w-[34px]">{timeLabel(length)}</span>
            </div>
          </div>

          <div className="relative flex items-center justify-end gap-1">
            <div className="relative">
              <IconBtn
                title={`Stream quality · ${qual.chip}${codec && quality === 'original' ? ` · ${codec}` : ''}`}
                active={qualOpen}
                onClick={() => setQualOpen((open) => !open)}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                  <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" />
                </svg>
                {quality !== 'original' ? <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-accent" /> : null}
              </IconBtn>
              {qualOpen ? (
                <>
                  <button type="button" className="fixed inset-0 z-[21]" aria-label="Close quality" onClick={() => setQualOpen(false)} />
                  <div className="absolute bottom-14 right-0 z-[22] w-[280px] rounded-xl border border-line bg-surface-2 p-1.5 shadow-[0_20px_50px_#000000b3]">
                    <div className="px-2.5 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Stream quality</div>
                    {QUAL.map((row) => (
                      <button
                        key={String(row.id)}
                        type="button"
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-surface-3"
                        style={{ color: row.id === quality ? '#F2F0EB' : '#A8A6A0' }}
                        onClick={() => { setQuality(row.id); setQualOpen(false); }}
                      >
                        <span className="w-3.5 text-[13px] text-accent">{row.id === quality ? '✓' : ''}</span>
                        <span className="flex flex-col gap-0.5">
                          <span className="text-sm">{row.label}</span>
                          <span className="font-mono text-[11px] text-text-3">
                            {row.id === 'original' && codec ? `${codec} · direct` : row.sub}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
            <IconBtn title="Queue" on={queueOpen} active={queueOpen} onClick={() => setQueueOpen(!queueOpen)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="M4 6h12M4 12h12M4 18h7" />
                <path d="M16 15v6l5-3z" fill="currentColor" />
              </svg>
            </IconBtn>
            <div
              className="relative shrink-0"
              onMouseEnter={() => { window.clearTimeout(volT.current); setVolOpen(true); }}
              onMouseLeave={() => { volT.current = window.setTimeout(() => setVolOpen(false), 250); }}
            >
              {volOpen ? (
                <div className="absolute bottom-10 left-1/2 z-[22] -translate-x-1/2 pb-[18px] pt-3.5">
                  <div className="flex w-11 flex-col items-center gap-2.5 rounded-[22px] border border-line bg-surface-2 py-3.5 shadow-[0_16px_40px_#00000099]">
                    <span className="font-mono text-[10px] text-text-2">{Math.round(volOn * 100)}</span>
                    <div className="flex h-28 w-6 cursor-pointer justify-center" onClick={volAt}>
                      <div className="relative h-full w-1 rounded-sm bg-white/20">
                        <div className="absolute inset-x-0 bottom-0 rounded-sm bg-text-1" style={{ height: `${volOn * 100}%` }} />
                        <div className="absolute left-1/2 h-3 w-3 -translate-x-1/2 rounded-full bg-text-1" style={{ bottom: `${volOn * 100}%`, marginBottom: -6 }} />
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
              <IconBtn title={muted ? 'Unmute' : 'Mute'} active={volOpen} onClick={() => setMuted(!muted)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor" />
                  {muted || volume === 0 ? <path d="M16 9l5 6M21 9l-5 6" /> : volume > 0.5 ? <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" /> : <path d="M16 8.5a5 5 0 0 1 0 7" />}
                </svg>
              </IconBtn>
            </div>
            <IconBtn title="Now playing" active={expanded} onClick={() => setExpanded(true)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
              </svg>
            </IconBtn>
          </div>
        </div>
      </div>

      {queueOpen && !expanded ? (
        <>
          <button type="button" className="fixed inset-0 z-[18]" aria-label="Close queue" onClick={() => setQueueOpen(false)} />
          <aside className="fixed bottom-[100px] right-6 z-[19] flex max-h-[min(560px,calc(100vh-180px))] w-[380px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-xl border border-line bg-[#141417f7] shadow-[0_24px_60px_#000000b3] backdrop-blur-[16px]">
            {queueList}
          </aside>
        </>
      ) : null}

      {expanded ? (
        <div className={`fixed inset-x-0 bottom-0 z-[35] bg-bg ${desktop ? 'top-12' : 'top-16'}`}>
          <button type="button" className="absolute left-10 top-6 text-sm text-text-2 hover:text-text-1" onClick={() => setExpanded(false)}>
            Close
          </button>
          <div className="mx-auto flex h-full max-w-[1440px] gap-16 overflow-auto px-10 pb-8 pt-16">
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-8">
              <div
                className="aspect-square w-full max-w-[480px] overflow-hidden rounded-xl shadow-[0_30px_70px_#000000b3]"
                style={{ background: current.album.coverUrl ? '#141417' : posterTone(current.album.title) }}
              >
                {current.album.coverUrl ? <img src={current.album.coverUrl} alt="" className="art-edge h-full w-full object-cover" /> : null}
              </div>
              <div className="flex w-full max-w-[480px] items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-[28px] font-bold leading-none">{current.track.title}</div>
                  <button type="button" className="mt-2 truncate text-[15px] text-text-2 hover:text-text-1" onClick={openAlbum}>
                    {current.track.artistName || current.album.artistName}
                  </button>
                </div>
                <IconBtn title={heart ? 'Remove from liked' : 'Like'} on={heart} onClick={() => toggleLike(current.track.id)}>
                  <Heart on={heart} size={20} />
                </IconBtn>
              </div>
              <div className="w-full max-w-[480px]">
                {transport}
                <div className="mt-3 flex items-center gap-2.5 font-mono text-[11px] text-text-3">
                  <span className="w-[34px] text-right">{timeLabel(position)}</span>
                  {seekBar}
                  <span className="w-[34px]">{length ? timeLabel(length) : ''}</span>
                </div>
              </div>
            </div>
            <aside className="hidden h-full w-[380px] shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-surface-1 lg:flex">
              {queueList}
            </aside>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="pointer-events-none fixed bottom-[104px] left-1/2 z-40 -translate-x-1/2 rounded-lg bg-text-1 px-[18px] py-3 text-sm font-medium text-bg shadow-[0_12px_32px_#00000080]">
          {toast}
        </div>
      ) : null}
    </>
  );
};
