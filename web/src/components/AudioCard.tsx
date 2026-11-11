import { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';
import { IAudioCollection } from '../types';
import { AudioCover } from './AudioCover';
import { EqBars } from './EqBars';

const chip = 'absolute top-2.5 rounded-[3px] bg-[#0B0B0Dcc] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.04em] text-text-1';

/** Hours and minutes left, or the whole length: "6h 10m", "42m". */
export const hoursLabel = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
};

/** "Part 12 of 37 · 6h 10m left", "Finished", or the parts and length when not started. */
export const audioProgressLabel = (collection: IAudioCollection) => {
  const { progress, partCount, duration } = collection;
  if (progress.finished) return 'Finished';
  if (!progress.started) {
    return [partCount > 1 ? `${partCount} parts` : '', duration ? hoursLabel(duration) : ''].filter(Boolean).join(' · ');
  }
  return [`${progress.playedCount} of ${partCount} played`, progress.remaining ? `${hoursLabel(progress.remaining)} left` : ''].filter(Boolean).join(' · ');
};

/** Cover (or a title tile when there's none), progress along the bottom, title and progress line. */
export const AudioCard = ({
  collection,
  playing = false,
  widthClass = 'w-[180px]',
  onPlay,
}: {
  collection: IAudioCollection;
  playing?: boolean;
  widthClass?: string;
  onPlay?: () => void;
}) => {
  const { title, coverUrl, progress, duration } = collection;
  const done = duration ? Math.min(1, Math.max(0, 1 - progress.remaining / duration)) : 0;
  const sub = collection.author || collection.groupTitle || '';
  const play = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onPlay?.();
  };
  return (
    <Link to={`/audio/${collection.id}`} className={`group block min-w-0 shrink-0 text-text-1 hover:text-text-1 ${widthClass}`}>
      <div
        className={`relative aspect-square overflow-hidden rounded-lg transition-[box-shadow] group-hover:shadow-[0_0_0_2px_#E8BC5A] ${coverUrl ? '' : 'art-edge'}`}
        style={{ background: coverUrl ? '#141417' : posterTone(title) }}
      >
        {coverUrl ? <AudioCover src={coverUrl} width={240} /> : (
          <span className="absolute inset-x-0 bottom-0 p-3.5 pr-12 font-display text-lg font-bold leading-[1.05] text-white/80 [text-wrap:balance]">
            {title}
          </span>
        )}
        {playing ? (
          <div className="absolute left-2.5 top-2.5 flex h-6 items-center gap-1.5 rounded bg-[#0B0B0Dcc] px-2 font-mono text-[10px] tracking-[0.06em] text-accent">
            <EqBars size={10} playing />
            PLAYING
          </div>
        ) : progress.finished ? (
          <span className={`${chip} left-2.5 text-accent`}>✓ FINISHED</span>
        ) : collection.partCount > 1 ? (
          <span className={`${chip} left-2.5`}>{collection.partCount}</span>
        ) : null}
        {progress.started && !progress.finished ? (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
            <div className="h-full bg-accent" style={{ width: `${Math.max(2, done * 100)}%` }} />
          </div>
        ) : null}
        {onPlay ? (
          <button
            type="button"
            title={progress.started && !progress.finished ? 'Continue' : 'Play'}
            className="absolute bottom-3 right-2.5 flex h-11 w-11 translate-y-1.5 items-center justify-center rounded-full bg-accent text-accent-on opacity-0 shadow-[0_8px_20px_#00000080] transition-[opacity,transform,background] hover:bg-accent-hover group-hover:translate-y-0 group-hover:opacity-100"
            onClick={play}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5" aria-hidden>
              <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" />
            </svg>
          </button>
        ) : null}
      </div>
      <div className="mt-2.5 truncate text-sm font-medium">{title}</div>
      <div className="mt-[3px] truncate text-[13px] text-text-3">{sub || audioProgressLabel(collection)}</div>
      {sub ? <div className="mt-[2px] truncate font-mono text-[11px] text-text-3">{audioProgressLabel(collection)}</div> : null}
    </Link>
  );
};
