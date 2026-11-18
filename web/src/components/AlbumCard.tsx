import { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';
import { ArtImage } from './ArtImage';
import { AlbumKind } from '../types';
import { EqBars } from './EqBars';

const kindBadge = (kind?: AlbumKind) => {
  if (kind === 'single') return 'SINGLE';
  if (kind === 'compilation') return 'COMP';
  if (kind === 'soundtrack') return 'OST';
  return '';
};

const chip = 'absolute top-2.5 rounded-[3px] bg-[#0B0B0Dcc] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.04em] text-text-1';

export const AlbumCard = ({
  to,
  title,
  artist,
  year,
  imageUrl,
  albumKind,
  trackCount,
  playing = false,
  widthClass = 'w-[180px]',
  onPlay,
}: {
  to: string;
  title: string;
  artist?: string;
  year?: number | null;
  imageUrl?: string | null;
  albumKind?: AlbumKind;
  trackCount?: number;
  playing?: boolean;
  widthClass?: string;
  onPlay?: () => void;
}) => {
  const badge = kindBadge(albumKind);
  const sub = [artist, year].filter(Boolean).join(' · ');
  const play = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onPlay?.();
  };
  return (
    <Link to={to} className={`group block min-w-0 shrink-0 text-text-1 hover:text-text-1 ${widthClass}`}>
      <div
        className={`relative aspect-square overflow-hidden rounded-lg transition-[box-shadow] group-hover:shadow-[0_0_0_2px_#E8BC5A] ${imageUrl ? '' : 'art-edge'}`}
        style={{ background: imageUrl ? '#141417' : posterTone(title) }}
      >
        {imageUrl ? <ArtImage src={imageUrl} className="art-edge" /> : null}
        {!imageUrl ? (
          <span className="absolute inset-x-0 bottom-0 p-3.5 pr-12 font-display text-lg font-bold leading-[1.05] text-white/80 [text-wrap:balance]">
            {title}
          </span>
        ) : null}
        {playing ? (
          <div className="absolute left-2.5 top-2.5 flex h-6 items-center gap-1.5 rounded bg-[#0B0B0Dcc] px-2 font-mono text-[10px] tracking-[0.06em] text-accent">
            <EqBars size={10} playing />
            NOW PLAYING
          </div>
        ) : trackCount ? (
          <span className={`${chip} left-2.5`}>{trackCount}</span>
        ) : null}
        {badge ? <span className={`${chip} right-2.5`}>{badge}</span> : null}
        {onPlay ? (
          <button
            type="button"
            title="Play"
            className="absolute bottom-2.5 right-2.5 flex h-11 w-11 translate-y-1.5 items-center justify-center rounded-full bg-accent text-accent-on opacity-0 shadow-[0_8px_20px_#00000080] transition-[opacity,transform,background] hover:bg-accent-hover group-hover:translate-y-0 group-hover:opacity-100"
            onClick={play}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5" aria-hidden>
              <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" />
            </svg>
          </button>
        ) : null}
      </div>
      <div className="mt-2.5 truncate text-sm font-medium">{title}</div>
      {sub ? <div className="mt-[3px] truncate text-[13px] text-text-3">{sub}</div> : null}
    </Link>
  );
};
