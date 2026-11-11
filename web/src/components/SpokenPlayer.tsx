import { MouseEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { putJson } from '../api';
import { artSized } from '../lib/art';
import { posterTone, timeLabel } from '../lib/format';
import { useMusic } from '../store/music';
import { SleepMode, SPEEDS, spokenCurrent, useSpoken } from '../store/spoken';

const partUrl = (partId: string) => `/api/audio-library/parts/${partId}/stream`;
const SAVE_EVERY = 5;

const SLEEP_OPTIONS: Array<{ id: SleepMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 15, label: '15 minutes' },
  { id: 30, label: '30 minutes' },
  { id: 60, label: '1 hour' },
  { id: 'part', label: 'End of this part' },
];

const speedLabel = (rate: number) => `${rate}×`;

const Pop = ({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) => (
  <>
    <button type="button" className="fixed inset-0 z-[21]" aria-label={`Close ${title}`} onClick={onClose} />
    <div className="absolute bottom-14 right-0 z-[22] w-[220px] rounded-xl border border-line bg-surface-2 p-1.5 shadow-[0_20px_50px_#000000b3]">
      <div className="px-2.5 pb-2 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">{title}</div>
      {children}
    </div>
  </>
);

const SkipIcon = ({ seconds, forward }: { seconds: number; forward?: boolean }) => (
  <span className="relative flex h-6 w-6 items-center justify-center">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden
      style={forward ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4 3.5v4h4" />
    </svg>
    <span className="absolute font-mono text-[8.5px] font-semibold leading-none">{seconds}</span>
  </span>
);

/**
 * Bottom bar for Audio libraries. Saves progress every few seconds and on pause / part end (the
 * server marks a part played near its end), moves on to the next part, and stops for the sleep
 * timer. Shown only while something from an Audio library is loaded.
 */
export const SpokenPlayer = () => {
  const navigate = useNavigate();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const collection = useSpoken((s) => s.collection);
  const parts = useSpoken((s) => s.parts);
  const index = useSpoken((s) => s.index);
  const part = useSpoken(spokenCurrent);
  const playing = useSpoken((s) => s.playing);
  const startAt = useSpoken((s) => s.startAt);
  const seekTo = useSpoken((s) => s.seekTo);
  const position = useSpoken((s) => s.position);
  const duration = useSpoken((s) => s.duration);
  const rate = useSpoken((s) => s.rate);
  const sleep = useSpoken((s) => s.sleep);
  const sleepAt = useSpoken((s) => s.sleepAt);
  const { setPlaying, skip, seek, playIndex, setProgress, consumeStart, consumeSeek, setRate, setSleep, bumpSaved, stop } = useSpoken.getState();
  const [menu, setMenu] = useState<'speed' | 'sleep' | null>(null);
  const lastSaved = useRef(-1);

  const save = useCallback((el: HTMLAudioElement | null, opts: { watched?: boolean } = {}) => {
    const state = useSpoken.getState();
    const current = spokenCurrent(state);
    if (!current || !el) return Promise.resolve();
    const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : current.duration || 0;
    if (!total) return Promise.resolve();
    return putJson('/api/progress', {
      itemKind: 'audio',
      itemId: current.id,
      positionSeconds: opts.watched ? total : el.currentTime,
      durationSeconds: total,
      ...(opts.watched ? { watched: true } : {}),
    }).catch(() => undefined);
  }, []);

  // A new part: load it (the resume position is applied once its length is known).
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !part) return;
    lastSaved.current = -1;
    el.src = partUrl(part.id);
    el.playbackRate = useSpoken.getState().rate;
    if (useSpoken.getState().playing) void el.play().catch(() => undefined);
  }, [part?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !part) return;
    if (playing) void el.play().catch(() => undefined);
    else el.pause();
  }, [playing, part]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || seekTo === null) return;
    el.currentTime = seekTo;
    setProgress(seekTo, duration);
    consumeSeek();
  }, [seekTo, consumeSeek, setProgress, duration]);

  // Music starting (or a video) ends this session; progress is saved first.
  useEffect(() => useMusic.subscribe((state, prev) => {
    if (state.playing && !prev.playing && useSpoken.getState().collection) {
      const el = audioRef.current;
      el?.pause();
      void save(el).then(bumpSaved);
      stop();
    }
  }), [save, bumpSaved, stop]);

  useEffect(() => {
    if (!part || !collection || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: part.title,
      artist: collection.author || collection.groupTitle || '',
      album: collection.title,
      artwork: collection.coverUrl ? [{ src: collection.coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
    navigator.mediaSession.setActionHandler('play', () => setPlaying(true));
    navigator.mediaSession.setActionHandler('pause', () => setPlaying(false));
    navigator.mediaSession.setActionHandler('seekbackward', () => skip(-15));
    navigator.mediaSession.setActionHandler('seekforward', () => skip(30));
    navigator.mediaSession.setActionHandler('previoustrack', () => playIndex(index - 1));
    navigator.mediaSession.setActionHandler('nexttrack', () => playIndex(index + 1));
  }, [part, collection, index, setPlaying, skip, playIndex]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (!useSpoken.getState().collection) return;
      if (event.key === ' ') {
        event.preventDefault();
        setPlaying(!useSpoken.getState().playing);
      } else if (event.key === 'ArrowLeft' && event.shiftKey) {
        skip(-15);
      } else if (event.key === 'ArrowRight' && event.shiftKey) {
        skip(30);
      } else if (event.key === 'Escape') {
        setMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPlaying, skip]);

  if (!collection || !part) {
    return <audio ref={audioRef} preload="metadata" />;
  }

  const length = duration || part.duration || 0;
  const pct = length > 0 ? Math.min(1, position / length) : 0;
  const sleepLeft = sleepAt ? Math.max(0, Math.round((sleepAt - Date.now()) / 1000)) : 0;
  const openCollection = () => navigate(`/audio/${collection.id}`);
  const close = () => {
    const el = audioRef.current;
    el?.pause();
    void save(el).then(bumpSaved);
    stop();
  };
  const seekAt = (event: MouseEvent<HTMLButtonElement>) => {
    if (!length) return;
    const box = event.currentTarget.getBoundingClientRect();
    seek(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * length);
  };

  return (
    <>
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          el.playbackRate = useSpoken.getState().rate;
          const at = useSpoken.getState().startAt;
          if (at && Number.isFinite(el.duration) && at < el.duration - 2) el.currentTime = at;
          consumeStart();
          setProgress(el.currentTime, Number.isFinite(el.duration) ? el.duration : part.duration || 0);
        }}
        onPlay={() => setPlaying(true)}
        onPause={(event) => {
          setPlaying(false);
          if (!event.currentTarget.ended) void save(event.currentTarget).then(bumpSaved);
        }}
        onTimeUpdate={(event) => {
          const el = event.currentTarget;
          if (startAt !== null) return; // not at the resume point yet
          setProgress(el.currentTime, Number.isFinite(el.duration) ? el.duration : part.duration || 0);
          const second = Math.floor(el.currentTime);
          // Not the first seconds: pressing play by mistake shouldn't mark a book as started.
          if (second >= SAVE_EVERY && second !== lastSaved.current && second % SAVE_EVERY === 0) {
            lastSaved.current = second;
            void save(el);
          }
          const { sleepAt: at } = useSpoken.getState();
          if (at && Date.now() >= at) {
            setSleep('off');
            setPlaying(false);
          }
        }}
        onEnded={(event) => {
          const el = event.currentTarget;
          void save(el, { watched: true }).then(bumpSaved);
          const state = useSpoken.getState();
          const last = state.index >= state.parts.length - 1;
          if (state.sleep === 'part') {
            setSleep('off');
            if (!last) playIndex(state.index + 1);
            setPlaying(false);
            return;
          }
          if (last) setPlaying(false);
          else playIndex(state.index + 1);
        }}
      />

      <div className="mn-no-drag fixed inset-x-0 bottom-0 z-30 border-t border-surface-2 bg-[#0B0B0Df2] backdrop-blur-[16px]">
        <div className="grid h-[88px] grid-cols-[minmax(0,1fr)_minmax(300px,680px)_minmax(0,1fr)] items-center gap-6 px-10">
          <div className="flex min-w-0 items-center gap-3.5">
            <button
              type="button"
              title="Go to collection"
              className="relative h-[52px] w-[52px] shrink-0 overflow-hidden rounded-md"
              style={{ background: collection.coverUrl ? '#141417' : posterTone(collection.title) }}
              onClick={openCollection}
            >
              {collection.coverUrl ? <img src={artSized(collection.coverUrl, 64)} alt="" className="art-edge h-full w-full object-cover" /> : null}
            </button>
            <div className="flex min-w-0 flex-col gap-0.5">
              <button type="button" className="truncate text-left text-[15px] font-semibold text-text-1" onClick={openCollection}>{part.title}</button>
              <button type="button" className="truncate text-left text-[13px] text-text-2 hover:text-text-1" onClick={openCollection}>
                {collection.title} · {index + 1} of {parts.length}
              </button>
            </div>
          </div>

          <div className="flex min-w-0 flex-col items-stretch gap-0.5">
            <div className="flex items-center justify-center gap-1.5">
              <button type="button" title="Previous part" disabled={index === 0} className="flex h-10 w-10 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text-1 disabled:opacity-30" onClick={() => playIndex(index - 1)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M19 5l-9 7 9 7zM5 5h3v14H5z" /></svg>
              </button>
              <button type="button" title="Back 15 seconds (Shift+←)" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-2" onClick={() => skip(-15)}>
                <SkipIcon seconds={15} />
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
              <button type="button" title="Forward 30 seconds (Shift+→)" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-surface-2" onClick={() => skip(30)}>
                <SkipIcon seconds={30} forward />
              </button>
              <button type="button" title="Next part" disabled={index >= parts.length - 1} className="flex h-10 w-10 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text-1 disabled:opacity-30" onClick={() => playIndex(index + 1)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M5 5l9 7-9 7zM16 5h3v14h-3z" /></svg>
              </button>
            </div>
            <div className="flex items-center gap-2.5 font-mono text-[11px] text-text-3">
              <span className="w-[46px] text-right">{timeLabel(position)}</span>
              <button type="button" aria-label="Seek" className="relative flex h-3.5 min-w-0 flex-1 cursor-pointer items-center border-0 bg-transparent p-0" onClick={seekAt}>
                <div className="relative h-1 w-full rounded-sm bg-white/20">
                  <div className="absolute inset-y-0 left-0 rounded-sm bg-accent" style={{ width: `${pct * 100}%` }} />
                </div>
              </button>
              <span className="w-[46px]">{timeLabel(length)}</span>
            </div>
          </div>

          <div className="relative flex items-center justify-end gap-1">
            <div className="relative">
              <button
                type="button"
                title="Playback speed"
                className="flex h-10 min-w-[52px] items-center justify-center rounded-full px-2 font-mono text-[13px] font-medium hover:bg-surface-2"
                style={{ color: rate !== 1 ? '#E8BC5A' : '#A8A6A0', background: menu === 'speed' ? '#1C1C21' : undefined }}
                onClick={() => setMenu((open) => (open === 'speed' ? null : 'speed'))}
              >
                {speedLabel(rate)}
              </button>
              {menu === 'speed' ? (
                <Pop title="Speed" onClose={() => setMenu(null)}>
                  {SPEEDS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-surface-3"
                      style={{ color: value === rate ? '#F2F0EB' : '#A8A6A0' }}
                      onClick={() => { setRate(value); setMenu(null); }}
                    >
                      <span className="w-3.5 text-[13px] text-accent">{value === rate ? '✓' : ''}</span>
                      {value === 1 ? 'Normal' : speedLabel(value)}
                    </button>
                  ))}
                </Pop>
              ) : null}
            </div>
            <div className="relative">
              <button
                type="button"
                title="Sleep timer"
                className="flex h-10 items-center justify-center gap-1.5 rounded-full px-2.5 hover:bg-surface-2"
                style={{ color: sleep !== 'off' ? '#E8BC5A' : '#A8A6A0', background: menu === 'sleep' ? '#1C1C21' : undefined }}
                onClick={() => setMenu((open) => (open === 'sleep' ? null : 'sleep'))}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
                </svg>
                {sleep === 'part' ? <span className="font-mono text-[11px]">part</span> : null}
                {typeof sleep === 'number' ? <span className="font-mono text-[11px]">{timeLabel(sleepLeft)}</span> : null}
              </button>
              {menu === 'sleep' ? (
                <Pop title="Sleep timer" onClose={() => setMenu(null)}>
                  {SLEEP_OPTIONS.map((option) => (
                    <button
                      key={String(option.id)}
                      type="button"
                      className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-surface-3"
                      style={{ color: option.id === sleep ? '#F2F0EB' : '#A8A6A0' }}
                      onClick={() => { setSleep(option.id); setMenu(null); }}
                    >
                      <span className="w-3.5 text-[13px] text-accent">{option.id === sleep ? '✓' : ''}</span>
                      {option.label}
                    </button>
                  ))}
                </Pop>
              ) : null}
            </div>
            <div className="mx-1 h-5 w-px shrink-0 bg-line" />
            <button
              type="button"
              title="Stop and close"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text-1"
              onClick={close}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
