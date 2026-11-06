import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';

interface IPosterCardProps {
  to: string;
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
  progress?: number;
  watched?: boolean;
  unwatchedCount?: number;
  quality?: string | null;
  widthClass?: string;
  overlaySize?: string;
}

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
}: IPosterCardProps) => (
  <Link to={to} className={`group block min-w-0 shrink-0 text-text-1 hover:text-text-1 ${widthClass}`}>
    <div
      className={`relative flex aspect-[2/3] items-end overflow-hidden rounded-lg p-3 transition-[box-shadow] group-hover:shadow-[0_0_0_2px_#E8BC5A] ${imageUrl ? '' : 'art-edge'}`}
      style={{ background: imageUrl ? '#141417' : posterTone(title) }}
    >
      {imageUrl ? (
        <img src={imageUrl} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className={`relative z-[1] text-balance font-display font-bold leading-[1.05] text-white/80 ${overlaySize}`}>
          {title}
        </span>
      )}
      {watched ? (
        <div
          title="Watched"
          className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-bg text-xs text-success"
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
    <div className="mt-2.5 truncate text-sm font-medium">{title}</div>
    {subtitle ? <div className="mt-0.5 truncate font-mono text-[11px] text-text-3">{subtitle}</div> : null}
  </Link>
);
