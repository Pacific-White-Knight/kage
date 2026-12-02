import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getJson, putJson } from '../api';
import { DeleteMovieDialog } from '../components/DeleteMovieDialog';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { FileInfoDialog } from '../components/FileInfoDialog';
import { FindDownloadMenuItems } from '../components/FindDownloadButton';
import { FixMatchModal, MatchToast, rematchPath, rematchToast, UnmatchDialog, useMatchToast } from '../components/FixMatchModal';
import { CastRow } from '../components/CastRow';
import { CollectionRow } from '../components/CollectionRow';
import { Menu } from '../components/Menu';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { OnlineSoundtrackSection } from '../components/OnlineSoundtrackSection';
import { SoundtrackChip, SoundtrackSection } from '../components/SoundtrackSection';
import { PosterRowSkeleton, TitleDetailSkeleton } from '../components/Skeleton';
import { TitleCredit } from '../components/TitleCredit';
import { TitleHero } from '../components/TitleHero';
import { audioLabel, filesByQuality, moviePlayTo, movieResumes, playVersionFromFile, preferredFileId, qualityMeta, runtimeLabel, titleScoreChips } from '../lib/format';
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
  const [fileInfoOpen, setFileInfoOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const idRef = useRef(id);
  idRef.current = id;
  const soundtrackRef = useRef<HTMLElement>(null);
  /** The soundtrack suggestion found online is showing (no soundtrack in the music library). */
  const [onlineShown, setOnlineShown] = useState(false);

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
  const resume = movieResumes(movie);
  const playTo = moviePlayTo(movie, file);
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
        credit={<TitleCredit directors={movie.directors} directorLinks={movie.directorLinks} composers={movie.composers} />}
        meta={meta}
        metaExtra={soundtracks.length || onlineShown ? (
          <SoundtrackChip onClick={() => soundtrackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
        ) : null}
        rating={movie.rating}
        scores={movie.scores?.length ? movie.scores : titleScoreChips(movie.score)}
        ratingKey={`movie:${movie.id}`}
        genres={movie.genres}
        playLabel={resume ? 'Resume' : 'Play'}
        playTo={playTo}
        stores={movie.stores}
        versions={versions}
        selectedVersionId={file?.id}
        onSelectVersion={setFileId}
        versionOpen={versionOpen}
        onVersionOpenChange={(open) => { setVersionOpen(open); if (open) setMoreOpen(false); }}
        restartTo={resume && file ? `/play/${file.id}` : null}
        trailerKey={movie.trailerKey}
        watched={movie.watched}
        onToggleWatched={() => { void putJson('/api/watched', { itemKind: 'movie', itemId: movie.id, watched: !movie.watched }).then(load); }}
        progress={resume ? { position: movie.playback?.positionSeconds || 0, duration: movie.playback?.durationSeconds || 0 } : null}
        synopsis={movie.overview}
        cast={movie.cast}
        more={(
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
                <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setFileInfoOpen(true); }}>File info</button>
                {admin ? (
                  <>
                    <div className="mx-1 my-1.5 h-px bg-line" />
                    <FindDownloadMenuItems kind="movie" title={movie.title} year={movie.year} onPick={closeMore} />
                  </>
                ) : null}
                {admin ? (
                  <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setEditing(true); }}>Edit metadata</button>
                ) : null}
                {admin ? (
                  <>
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setFixOpen(true); }}>Fix match…</button>
                    <div className="mx-1 my-1.5 h-px bg-line" />
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm text-danger hover:bg-surface-3" onClick={() => { setMoreOpen(false); setUnmatchOpen(true); }}>Unmatch</button>
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm text-danger hover:bg-surface-3" onClick={() => { setMoreOpen(false); setDeleteOpen(true); }}>Delete from disk…</button>
                  </>
                ) : null}
              </div>
            ) : null}
          </Menu>
        )}
      />
      {fileInfoOpen ? <FileInfoDialog id={movie.id} title={movie.title} onClose={() => setFileInfoOpen(false)} /> : null}
      {deleteOpen ? (
        <DeleteMovieDialog
          id={movie.id}
          title={movie.title}
          onClose={() => setDeleteOpen(false)}
          onDone={(result) => {
            // Gone from the library: this page has nothing left to show. (Failures with the movie
            // gone are leftover sidecars: subtitles, artwork the Recycle Bin refused.)
            if (result.removed) {
              navigate('/movies', {
                state: { toast: result.failed.length ? `Deleted ${movie.title} · ${result.failed.length} file(s) couldn't be removed` : `Deleted ${movie.title}` },
              });
            } else load();
          }}
        />
      ) : null}

      <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
        <CastRow cast={movie.cast} />

        {soundtracks.length ? (
          <SoundtrackSection ref={soundtrackRef} soundtracks={soundtracks} movie={movie} />
        ) : movie.id === id ? (
          <OnlineSoundtrackSection
            ref={soundtrackRef}
            src={`/api/movies/${movie.id}/soundtracks/online`}
            tmdbId={movie.tmdbId}
            onShown={setOnlineShown}
          />
        ) : null}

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
