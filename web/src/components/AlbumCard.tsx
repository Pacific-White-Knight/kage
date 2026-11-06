import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';

export const AlbumCard = ({
  to,
  title,
  artist,
  imageUrl,
  widthClass = 'w-[180px]',
}: {
  to: string;
  title: string;
  artist?: string;
  imageUrl?: string | null;
  widthClass?: string;
}) => (
  <Link to={to} className={`group block shrink-0 text-text-1 hover:text-text-1 ${widthClass}`}>
    <div
      className={`relative aspect-square overflow-hidden rounded-md transition-[box-shadow] group-hover:shadow-[0_0_0_2px_#E8BC5A] ${imageUrl ? '' : 'art-edge'}`}
      style={{ background: imageUrl ? '#141417' : posterTone(title) }}
    >
      {imageUrl ? <img src={imageUrl} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" /> : null}
    </div>
    <div className="mt-2.5 truncate text-sm font-medium">{title}</div>
    {artist ? <div className="mt-0.5 truncate text-xs text-text-3">{artist}</div> : null}
  </Link>
);
