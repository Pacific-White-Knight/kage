import { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';
import { artSized } from '../lib/art';

export const ContinueCard = ({
  to,
  title,
  meta,
  imageUrl,
  progress,
  widthClass = 'w-[320px]',
  menuOpen,
  onMore,
  onContextMenu,
}: {
  to: string;
  title: string;
  meta?: string;
  imageUrl?: string | null;
  progress?: number;
  widthClass?: string;
  menuOpen?: boolean;
  onMore?: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) => (
  <Link
    to={to}
    className={`block shrink-0 text-text-1 hover:text-text-1 ${widthClass}`}
    onContextMenu={onContextMenu}
  >
    <div
      className={`relative aspect-video overflow-hidden rounded-lg transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A] ${imageUrl ? '' : 'art-edge'}`}
      style={{ background: imageUrl ? '#141417' : posterTone(title) }}
    >
      {imageUrl ? <img src={artSized(imageUrl, 360)} alt="" decoding="async" className="art-edge absolute inset-0 h-full w-full object-cover" /> : null}
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0B0B0Daa] text-sm text-text-1">▶</div>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
        <div className="h-full bg-accent" style={{ width: `${Math.round((progress || 0) * 100)}%` }} />
      </div>
    </div>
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
