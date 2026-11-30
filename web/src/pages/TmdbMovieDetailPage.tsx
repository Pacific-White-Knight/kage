import { useEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { getJson } from '../api';
import { CastRow } from '../components/CastRow';
import { CollectionRow } from '../components/CollectionRow';
import { FindDownloadButton } from '../components/FindDownloadButton';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { PosterRowSkeleton, TitleDetailSkeleton } from '../components/Skeleton';
import { OnlineSoundtrackSection } from '../components/OnlineSoundtrackSection';
import { SoundtrackChip } from '../components/SoundtrackSection';
import { TitleCredit } from '../components/TitleCredit';
import { TitleHero } from '../components/TitleHero';
import { runtimeLabel, titleScoreChips } from '../lib/format';
import { IMovieCollection, ITmdbMovieDetail, ITmdbTitleCard } from '../types';

/**
 * A movie that isn't in the library (/movies/tmdb/:tmdbId, from a person's filmography or a
 * collection): the library movie page's hero and cast, filled from TMDB, with nothing to play; its
 * collection, and TMDB's "More like this" (none of the library's titles: each opens its TMDB page).
 */
export const TmdbMovieDetailPage = () => {
  const { tmdbId } = useParams();
  const [data, setData] = useState<{ id: string; movie: ITmdbMovieDetail } | null>(null);
  const [failed, setFailed] = useState('');
  /** null while loading: the rows hold their place with skeletons. */
  const [similar, setSimilar] = useState<{ id: string; rows: ITmdbTitleCard[] } | null>(null);
  const [collection, setCollection] = useState<{ id: string; row: IMovieCollection | null } | null>(null);
  const [soundtrackShown, setSoundtrackShown] = useState(false);
  const soundtrackRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!tmdbId) return;
    let cancelled = false;
    setFailed('');
    getJson<ITmdbMovieDetail>(`/api/tmdb/movies/${encodeURIComponent(tmdbId)}`)
      .then((movie) => { if (!cancelled) setData({ id: tmdbId, movie }); })
      .catch((err: unknown) => { if (!cancelled) setFailed(err instanceof Error ? err.message : 'Couldn\'t load this movie.'); });
    getJson<ITmdbTitleCard[]>(`/api/tmdb/movies/${encodeURIComponent(tmdbId)}/similar`).then(
      (rows) => { if (!cancelled) setSimilar({ id: tmdbId, rows }); },
      () => { if (!cancelled) setSimilar({ id: tmdbId, rows: [] }); },
    );
    getJson<IMovieCollection | null>(`/api/tmdb/movies/${encodeURIComponent(tmdbId)}/collection`).then(
      (row) => { if (!cancelled) setCollection({ id: tmdbId, row }); },
      () => { if (!cancelled) setCollection({ id: tmdbId, row: null }); },
    );
    return () => { cancelled = true; };
  }, [tmdbId]);

  if (failed) {
    return (
      <main className="px-10 pb-24 pt-14">
        <div className="text-sm text-text-2">Couldn’t load this movie from TMDB. {failed}</div>
      </main>
    );
  }
  if (!data || data.id !== tmdbId) return <TitleDetailSkeleton kind="movie" />;
  const movie = data.movie;
  // In the library after all: the real page.
  if (movie.libraryId !== null) return <Navigate to={`/movies/${movie.libraryId}`} replace />;
  const similarRows = similar?.id === tmdbId ? similar.rows : null;
  const collectionRow = collection?.id === tmdbId ? collection.row : undefined;

  return (
    <div>
      <TitleHero
        kind="movie"
        kindLabel="Not in your library"
        title={movie.title}
        posterUrl={movie.posterUrl}
        credit={<TitleCredit directors={movie.directors} directorLinks={movie.directorLinks} composers={movie.composers} />}
        meta={[movie.year ? String(movie.year) : '', runtimeLabel(movie.runtime)]}
        metaExtra={soundtrackShown ? (
          <SoundtrackChip onClick={() => soundtrackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
        ) : null}
        rating={movie.rating}
        scores={movie.scores?.length ? movie.scores : titleScoreChips(movie.score)}
        genres={movie.genres}
        playLabel=""
        trailerKey={movie.trailerKey}
        synopsis={movie.overview}
        cast={movie.cast}
        find={<FindDownloadButton kind="movie" title={movie.title} year={movie.year} />}
      />

      <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
        <CastRow cast={movie.cast} />

        <OnlineSoundtrackSection
          ref={soundtrackRef}
          src={`/api/tmdb/movies/${encodeURIComponent(String(movie.tmdbId))}/soundtracks`}
          tmdbId={movie.tmdbId}
          onShown={setSoundtrackShown}
        />

        {collectionRow !== undefined ? (
          <CollectionRow collection={collectionRow} />
        ) : movie.collection ? (
          <PosterRowSkeleton title={movie.collection.name} count={4} />
        ) : null}

        {similarRows === null ? (
          <PosterRowSkeleton title="More like this" />
        ) : similarRows.length ? (
          <Row title="More like this">
            {similarRows.map((row) => (
              <PosterCard
                key={row.tmdbId}
                to={`/movies/tmdb/${row.tmdbId}`}
                title={row.title}
                subtitle={row.year ? String(row.year) : ''}
                imageUrl={row.posterUrl}
              />
            ))}
          </Row>
        ) : null}
      </main>
    </div>
  );
};
