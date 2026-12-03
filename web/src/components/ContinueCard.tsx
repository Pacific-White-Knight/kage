import { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { VideoThumb } from './VideoThumb';

/** Continue watching card: opens the movie / episode page; the ▶ button plays it straight away. */
export const ContinueCard = ({
  to,
  playTo,
  title,
  meta,
  imageUrl,
  progress,
  widthClass = 'w-[320px]',
  menuOpen,
  onMore,
  onContextMenu,
  showPlay = true,
}: {
  /** The movie or episode page. */
  to: string;
  /** Plays directly (the ▶ button); without it the ▶ is just a marker. */
  playTo?: string;
  title: string;
  meta?: string;
  imageUrl?: string | null;
  progress?: number;
  widthClass?: string;
  menuOpen?: boolean;
  onMore?: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Episodes that are not in the library yet have nothing to play. */
  showPlay?: boolean;
}) => (
  <Link
    to={to}
    className={`block shrink-0 text-text-1 transition-opacity duration-150 hover:text-text-1 hover:opacity-[0.92] ${widthClass}`}
    onContextMenu={onContextMenu}
  >
    <VideoThumb title={title} imageUrl={imageUrl} playTo={playTo} progress={progress} showPlay={showPlay} />
    <div className="mt-2.5 flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        {meta ? <div className="mt-0.5 font-mono text-[11px] text-text-3">{meta}</div> : null}
      </div>
      {onMore ? (
        <button
          type="button"
          title="More"
          className={`-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base leading-none ${
            menuOpen ? 'bg-surface-2 text-text-1' : 'bg-transparent text-text-2 hover:bg-surface-2 hover:text-text-1'
          }`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onMore(event);
          }}
        >
          ⋮
        </button>
      ) : null}
    </div>
  </Link>
);
