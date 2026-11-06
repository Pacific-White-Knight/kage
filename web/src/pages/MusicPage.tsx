import { useEffect, useState } from 'react';
import { getJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { PageShell } from '../components/PageShell';
import { Bone, PosterGridSkeleton } from '../components/Skeleton';
import { IAlbumCard } from '../types';

export const MusicPage = () => {
  const [albums, setAlbums] = useState<IAlbumCard[] | null>(null);
  useEffect(() => { void getJson<IAlbumCard[]>('/api/albums').then(setAlbums); }, []);
  return (
    <PageShell>
      <div className="mb-8 flex items-baseline gap-3.5">
        <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">Music</h1>
        {albums ? (
          <span className="font-mono text-[13px] text-text-3">{albums.length} albums</span>
        ) : (
          <Bone className="h-3.5 w-16" />
        )}
      </div>
      {!albums ? (
        <PosterGridSkeleton variant="album" />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-5 gap-y-7">
          {albums.map((album) => (
            <AlbumCard
              key={album.id}
              to={`/music/albums/${album.id}`}
              title={album.title}
              artist={album.artistName}
              imageUrl={album.coverUrl}
              widthClass="w-full"
            />
          ))}
        </div>
      )}
    </PageShell>
  );
};
