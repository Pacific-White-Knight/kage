import { MouseEvent, ReactNode, useRef } from 'react';
import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';
import { AnchoredMenu } from './AnchoredMenu';
import { ArtImage } from './ArtImage';

interface IPosterCardProps {
  /** Left out: the card isn't a link (e.g. a filmography title that's not in the library). */
  to?: string;
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
  progress?: number;
  watched?: boolean;
  unwatchedCount?: number;
  quality?: string | null;
  widthClass?: string;
  overlaySize?: string;
  onEdit?: () => void;
  menuOpen?: boolean;
  onMore?: (event: MouseEvent<HTMLButtonElement>) => void;
  onMenuClose?: () => void;
  moreMenu?: ReactNode;
  /** Just unmatched: greyed-out poster with an "Unmatched" label, kept in place in the grid. */
  unmatched?: boolean;
  /** Clicking the card runs this instead of going to `to` (e.g. an unmatched card opens Match…). */
  onOpen?: () => void;
  /** Shown on hover over an unmatched card. */
  openHint?: string;
  /** Gold ✓ badge, top right: the title is in the library (person filmography). */
  inLibrary?: boolean;
}

/** The card's link, or a plain block when it has nowhere to go. */
const CardLink = ({ to, className, onClick, children }: {
  to?: string;
  className: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}) => (to ? (
  <Link to={to} className={className} onClick={onClick}>{children}</Link>
) : (
  <div className={className}>{children}</div>
));

/** Height of a full-width card in a grid: 2:3 poster, title and subtitle lines. */
export const posterRowHeight = (width: number) => Math.round(width * 1.5) + 49;

const hoverBtn = (extra = '') => (
  `pointer-events-auto absolute bottom-2 flex h-9 w-9 items-center justify-center rounded-md drop-shadow-[0_1px_2px_#000000b3] transition-[opacity,color] duration-150 hover:text-accent ${extra}`
);

export const PosterCard = ({
  to,
  title,
  subtitle,
  imageUrl,
  progress,
  watched,
  unwatchedCount,
  quality,
  widthClass = 'w-[180px]',
  overlaySize = 'text-base',
  onEdit,
  menuOpen,
  onMore,
  onMenuClose,
  moreMenu,
  unmatched,
  onOpen,
  openHint,
  inLibrary,
}: IPosterCardProps) => {
  const moreRef = useRef<HTMLButtonElement>(null);
  const hoverActions = Boolean(onEdit || onMore);
  const shown = menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100';
  return (
    <div className={`group relative min-w-0 shrink-0 ${widthClass} ${menuOpen ? 'z-[6]' : 'hover:z-[5] focus-within:z-[5]'}`}>
      <CardLink
        to={to}
        className="block text-text-1 hover:text-text-1"
        onClick={onOpen ? (event) => { event.preventDefault(); onOpen(); } : undefined}
      >
        <div
          className={`relative flex aspect-[2/3] items-end overflow-hidden rounded-lg p-3 transition-[box-shadow] group-hover:shadow-[0_0_0_2px_#E8BC5A] ${imageUrl ? '' : 'art-edge'}`}
          style={{ background: imageUrl ? '#141417' : posterTone(title) }}
        >
          {imageUrl ? (
            <ArtImage src={imageUrl} className={unmatched ? 'art-edge opacity-25 grayscale' : 'art-edge'} />
          ) : (
            <span
              className={`relative z-[1] text-balance font-display font-bold leading-[1.05] text-white/80 transition-opacity duration-150 ${overlaySize} ${unmatched ? 'opacity-25' : menuOpen ? 'opacity-0' : 'group-hover:opacity-0 group-focus-within:opacity-0'}`}
            >
              {title}
            </span>
          )}
          {unmatched ? (
            <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-2 px-3 text-center">
              <span className="rounded-[3px] border border-line bg-[#0B0B0Dcc] px-2 py-1 font-mono text-[11px] uppercase tracking-[0.08em] text-text-1">
                Unmatched
              </span>
              {openHint ? (
                <span className="text-[12px] text-text-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  {openHint}
                </span>
              ) : null}
            </div>
          ) : null}
          {watched ? (
            <div
              title="Watched"
              className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-bg text-xs text-success"
            >
              ✓
            </div>
          ) : null}
          {inLibrary ? (
            <div
              title="In your library"
              className="absolute right-2 top-2 flex h-[22px] items-center rounded-full bg-accent px-2 text-[11px] font-semibold text-accent-on"
            >
              ✓
            </div>
          ) : null}
          {unwatchedCount ? (
            <div
              title="Unwatched episodes"
              className="absolute right-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-xl bg-accent px-[7px] font-mono text-[11px] font-medium text-accent-on"
            >
              {unwatchedCount}
            </div>
          ) : null}
          {quality ? (
            <span className="absolute left-2 top-2 rounded-[3px] bg-[#0B0B0Dcc] px-[5px] py-0.5 font-mono text-[10px] text-text-1">
              {quality}
            </span>
          ) : null}
          {progress && progress > 0 && progress < 1 ? (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
              <div className="h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          ) : null}
        </div>
        <div className={`mt-2.5 truncate text-sm font-medium ${unmatched ? 'text-text-3' : ''}`}>{title}</div>
        {subtitle ? <div className="mt-0.5 truncate font-mono text-[11px] text-text-3">{subtitle}</div> : null}
      </CardLink>
      {hoverActions ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 aspect-[2/3]">
          <div
            className={`absolute inset-0 rounded-lg transition-opacity duration-150 ${shown}`}
            style={{ background: 'linear-gradient(to top,#0B0B0Dcc,#0B0B0D59 40%,#0B0B0D59)' }}
          />
          {onEdit ? (
            <button
              type="button"
              title="Edit metadata"
              className={hoverBtn(`left-1 text-text-1 ${shown}`)}
              onClick={onEdit}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M13.5 6.5l4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : null}
          {onMore ? (
            <button
              ref={moreRef}
              type="button"
              title="More"
              className={hoverBtn(`right-1 ${menuOpen ? 'text-accent' : 'text-text-1'} ${shown}`)}
              onClick={onMore}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <circle cx="12" cy="5" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="12" cy="19" r="1.8" />
              </svg>
            </button>
          ) : null}
          {menuOpen ? (
            <AnchoredMenu anchor={moreRef} onClose={onMenuClose || (() => undefined)}>
              {moreMenu}
            </AnchoredMenu>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
