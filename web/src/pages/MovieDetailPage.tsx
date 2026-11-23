import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getJson, putJson } from '../api';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { FindDownloadMenuItems } from '../components/FindDownloadButton';
import { FixMatchModal, MatchToast, rematchPath, rematchToast, UnmatchDialog, useMatchToast } from '../components/FixMatchModal';
import { CastRow } from '../components/CastRow';
import { CollectionRow } from '../components/CollectionRow';
import { Menu } from '../components/Menu';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { SoundtrackChip, SoundtrackSection } from '../components/SoundtrackSection';
import { PosterRowSkeleton, TitleDetailSkeleton } from '../components/Skeleton';
import { TitleHero } from '../components/TitleHero';
import { audioLabel, filesByQuality, playVersionFromFile, preferredFileId, qualityMeta, runtimeLabel, titleScoreChips } from '../lib/format';
import { useSearchSources } from '../lib/search-sources';
import { useAuth } from '../store/auth';
import { IMovieCard, IMovieCollection } from '../types';

export const MovieDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const admin = useAuth((s) => s.user?.role === 'admin');
  // "Find download" lives in the ⋯ menu: load its sites before the menu opens.
  useSearchSources(admin);
  const [movie, setMovie] = useState<IMovieCard | null>(null);
  // null / undefined while loading: the rows hold their place with skeletons.
  const [similar, setSimilar] = useState<IMovieCard[] | null>(null);
  const [collection, setCollection] = useState<IMovieCollection | null | undefined>(undefined);
  const [fileId, setFileId] = useState('');
  const [fixOpen, setFixOpen] = useState(false);
  const [unmatchOpen, setUnmatchOpen] = useState(false);
  const [toast, setToast] = useMatchToast();
  const [editing, setEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const idRef = useRef(id);
  idRef.current = id;
  const soundtrackRef = useRef<HTMLElement>(null);

  const load = useCallback(() => {
    if (!id) return;
    const requested = id;
    void getJson<IMovieCard>(`/api/movies/${requested}`).then((data) => {
      if (idRef.current !== requested) return;
      setMovie(data);
      setFileId((current) => {
        const ids = (data.files || []).map((file) => file.id);
        if (current && ids.includes(current)) return current;
        return preferredFileId(data.files);
      });
    });
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!id) return;
    const requested = id;
    setSimilar(null);
    setCollection(undefined);
    void getJson<IMovieCard[]>(`/api/movies/${requested}/similar`).then(
      (rows) => { if (idRef.current === requested) setSimilar(rows); },
      () => { if (idRef.current === requested) setSimilar([]); },
    );
    void getJson<IMovieCollection | null>(`/api/movies/${requested}/collection`).then(
      (row) => { if (idRef.current === requested) setCollection(row); },
      () => { if (idRef.current === requested) setCollection(null); },
    );
  }, [id]);
  useEffect(() => {
    setMoreOpen(false);
    setVersionOpen(false);
    setFixOpen(false);
    setUnmatchOpen(false);
    setEditing(false);
  }, [id]);

  if (!movie) return <TitleDetailSkeleton kind="movie" />;
  const switching = Boolean(id && movie.id !== id);

  const soundtracks = movie.soundtracks || [];
  const versions = filesByQuality(movie.files).map(playVersionFromFile);
  const file = movie.files?.find((row) => row.id === fileId) || filesByQuality(movie.files)[0];
  const resume = Boolean(movie.playback && movie.playback.positionSeconds > 8 && !movie.watched);
  const playTo = file ? (resume ? `/play/${file.id}?start=${Math.floor(movie.playback?.positionSeconds || 0)}` : `/play/${file.id}`) : null;
  const audio = file ? audioLabel(file.audioCodecs) : '';
  const meta = [
    movie.year ? String(movie.year) : '',
    runtimeLabel(movie.runtime || (file?.duration ? Math.round(file.duration / 60) : null)),
    qualityMeta(movie.quality, movie.hdr),
    audio,
  ].filter(Boolean);

  return (
    <div aria-busy={switching || undefined} aria-label={switching ? 'Loading' : undefined}>
      <TitleHero
        kind="movie"
        title={movie.title}
        posterUrl={movie.posterUrl}
        credit={movie.directors?.length ? `Directed by ${movie.directors.join(', ')}` : ''}
        meta={meta}
        metaExtra={soundtracks.length ? (
          <SoundtrackChip onClick={() => soundtrackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
        ) : null}
        rating={movie.rating}
        scores={movie.scores?.length ? movie.scores : titleScoreChips(movie.score)}
        ratingKey={`movie:${movie.id}`}
        genres={movie.genres}
        playLabel={resume ? 'Resume' : 'Play'}
        playTo={playTo}
        versions={versions}
        selectedVersionId={file?.id}
        onSelectVersion={setFileId}
        versionOpen={versionOpen}
        onVersionOpenChange={(open) => { setVersionOpen(open); if (open) setMoreOpen(false); }}
        restartTo={resume && file ? `/play/${file.id}` : null}
        trailerUrl={movie.trailerKey ? `https://www.youtube.com/watch?v=${movie.trailerKey}` : null}
        watched={movie.watched}
        onToggleWatched={() => { void putJson('/api/watched', { itemKind: 'movie', itemId: movie.id, watched: !movie.watched }).then(load); }}
        progress={resume ? { position: movie.playback?.positionSeconds || 0, duration: movie.playback?.durationSeconds || 0 } : null}
        synopsis={movie.overview}
        cast={movie.cast}
        more={admin ? (
          <Menu open={moreOpen} onClose={closeMore}>
            <button
              type="button"
              title="More"
              className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-white/[0.12] text-lg text-text-1 hover:bg-white/[0.18]"
              style={{ background: moreOpen ? '#ffffff2e' : undefined }}
              onClick={() => { setMoreOpen((open) => !open); setVersionOpen(false); }}
            >
              ⋯
            </button>
            {moreOpen ? (
              <div className="absolute left-0 top-14 z-10 w-[220px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                {versions.length > 1 ? (
                  <>
                    <button
                      type="button"
                      className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3"
                      onClick={() => { setMoreOpen(false); setVersionOpen(true); }}
                    >
                      <span className="flex-1 text-left">Play version…</span>
                      <span className="font-mono text-[11px] text-text-3">{versions.length}</span>
                    </button>
                    <div className="mx-1 my-1.5 h-px bg-line" />
                  </>
                ) : null}
                <FindDownloadMenuItems kind="movie" title={movie.title} year={movie.year} onPick={closeMore} />
                {admin ? (
                  <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setEditing(true); }}>Edit metadata</button>
                ) : null}
                {admin ? (
                  <>
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setFixOpen(true); }}>Fix match…</button>
                    <div className="mx-1 my-1.5 h-px bg-line" />
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm text-danger hover:bg-surface-3" onClick={() => { setMoreOpen(false); setUnmatchOpen(true); }}>Unmatch</button>
                  </>
                ) : null}
              </div>
            ) : null}
          </Menu>
        ) : null}
      />

      <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
        <CastRow cast={movie.cast} />

        <SoundtrackSection ref={soundtrackRef} soundtracks={soundtracks} movie={movie} />

        {collection !== undefined ? (
          <CollectionRow collection={collection} />
        ) : movie.id === id && movie.collection ? (
          <PosterRowSkeleton title={movie.collection.name} count={4} />
        ) : null}

        {similar === null ? (
          <PosterRowSkeleton title="More like this" />
        ) : similar.length ? (
          <Row title="More like this">
            {similar.map((row) => (
              <PosterCard
                key={row.id}
                to={`/movies/${row.id}`}
                title={row.title}
                subtitle={[row.year, row.reason].filter(Boolean).join(' · ')}
                imageUrl={row.posterUrl}
              />
            ))}
          </Row>
        ) : null}
      </main>

      {editing ? (
        <EditMetadataModal
          kind="movie"
          id={movie.id}
          title={movie.title}
          year={movie.year}
          overview={movie.overview}
          rating={movie.rating}
          posterUrl={movie.posterUrl}
          backdropUrl={movie.backdropUrl}
          onClose={() => setEditing(false)}
          onDone={load}
        />
      ) : null}
      {fixOpen ? (
        <FixMatchModal
          kind="movie"
          id={movie.id}
          title={movie.title}
          year={movie.year}
          tmdbId={movie.tmdbId}
          filePath={file ? `${file.folder}\\${file.basename}` : ''}
          onClose={() => setFixOpen(false)}
          onDone={(result) => {
            setFixOpen(false);
            if (result.kind === 'movie' && result.id === movie.id) {
              setToast(rematchToast(result));
              load();
            } else {
              navigate(rematchPath(result), { state: { toast: rematchToast(result) } });
            }
          }}
        />
      ) : null}
      {unmatchOpen ? (
        <UnmatchDialog
          kind="movie"
          id={movie.id}
          title={movie.title}
          fileCount={movie.files?.length || 0}
          onClose={() => setUnmatchOpen(false)}
          onDone={() => navigate('/settings#unmatched')}
        />
      ) : null}
      <MatchToast text={toast} />
    </div>
  );
};
