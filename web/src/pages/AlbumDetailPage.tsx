import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getJson } from '../api';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { PageShell } from '../components/PageShell';
import { AlbumDetailSkeleton } from '../components/Skeleton';
import { posterTone, timeLabel } from '../lib/format';
import { useAuth } from '../store/auth';
import { useMusic } from '../store/music';
import { IAlbumCard } from '../types';

export const AlbumDetailPage = () => {
  const { id } = useParams();
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [album, setAlbum] = useState<IAlbumCard | null>(null);
  const [editing, setEditing] = useState(false);
  const playAlbum = useMusic((s) => s.playAlbum);
  const playTrack = useMusic((s) => s.playTrack);
  const idRef = useRef(id);
  idRef.current = id;
  const load = useCallback(() => {
    if (!id) return;
    const requested = id;
    void getJson<IAlbumCard>(`/api/albums/${requested}`).then((data) => {
      if (idRef.current !== requested) return;
      setAlbum(data);
    });
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setEditing(false); }, [id]);
  if (!album) return <AlbumDetailSkeleton />;
  const switching = Boolean(id && album.id !== id);
  return (
    <div aria-busy={switching || undefined} aria-label={switching ? 'Loading' : undefined}>
      <PageShell>
        <div className="flex flex-col gap-8 lg:flex-row">
          <div
            className={`relative h-64 w-64 shrink-0 overflow-hidden rounded-md shadow-poster ${album.coverUrl ? '' : 'art-edge'}`}
            style={{ background: album.coverUrl ? '#141417' : posterTone(album.title) }}
          >
            {album.coverUrl ? <img src={album.coverUrl} alt="" className="art-edge h-full w-full object-cover" /> : null}
          </div>
          <div className="flex-1">
            <div className="mb-3 font-mono text-xs uppercase tracking-[0.08em] text-accent">Album</div>
            <h1 className="font-display text-[clamp(40px,5vw,64px)] font-bold leading-[0.95] tracking-[-0.03em]">{album.title}</h1>
            <p className="mt-3 font-mono text-xs text-text-2">{[album.artistName, album.year].filter(Boolean).join(' · ')}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" className="inline-flex h-12 items-center rounded-lg bg-accent px-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover" onClick={() => playAlbum(album, 0)}>
                ▶ Play album
              </button>
              {admin ? (
                <button type="button" className="inline-flex h-12 items-center rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium hover:bg-white/[0.18]" onClick={() => setEditing(true)}>Edit</button>
              ) : null}
            </div>
            <div className="mt-8">
              {(album.tracks || []).map((track, index) => (
                <button
                  key={track.id}
                  type="button"
                  className="grid w-full grid-cols-[40px_minmax(0,1fr)_56px] items-center gap-4 rounded-[10px] px-3 py-3 text-left hover:bg-surface-1"
                  onClick={() => playTrack(album, track)}
                >
                  <span className="text-center font-mono text-sm text-text-3">{track.trackNumber || index + 1}</span>
                  <span className="truncate font-medium">{track.title}</span>
                  <span className="text-right font-mono text-xs text-text-3">{track.duration ? timeLabel(track.duration) : ''}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </PageShell>
      {editing ? (
        <EditMetadataModal
          kind="album"
          id={album.id}
          title={album.title}
          year={album.year}
          artistName={album.artistName}
          posterUrl={album.coverUrl}
          onClose={() => setEditing(false)}
          onDone={load}
        />
      ) : null}
    </div>
  );
};
