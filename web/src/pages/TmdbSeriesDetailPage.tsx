import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { getJson } from '../api';
import { CastRow } from '../components/CastRow';
import { FindDownloadButton } from '../components/FindDownloadButton';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { PosterRowSkeleton, TitleDetailSkeleton } from '../components/Skeleton';
import { TitleCredit } from '../components/TitleCredit';
import { TitleHero } from '../components/TitleHero';
import { titleScoreChips } from '../lib/format';
import { ITmdbSeriesDetail, ITmdbTitleCard } from '../types';

/**
 * A show that isn't in the library (/tv/tmdb/:tmdbId, from a person's filmography): the library
 * show page's hero and cast, filled from TMDB, with nothing to play and no episode list; then
 * TMDB's "More like this" (none of the library's shows: each opens its TMDB page).
 */
export const TmdbSeriesDetailPage = () => {
  const { tmdbId } = useParams();
  const [data, setData] = useState<{ id: string; show: ITmdbSeriesDetail } | null>(null);
  const [failed, setFailed] = useState('');

  /** null while loading: the row holds its place with a skeleton. */
  const [similar, setSimilar] = useState<{ id: string; rows: ITmdbTitleCard[] } | null>(null);

  useEffect(() => {
    if (!tmdbId) return;
    let cancelled = false;
    setFailed('');
    getJson<ITmdbSeriesDetail>(`/api/tmdb/tv/${encodeURIComponent(tmdbId)}`)
      .then((show) => { if (!cancelled) setData({ id: tmdbId, show }); })
      .catch((err: unknown) => { if (!cancelled) setFailed(err instanceof Error ? err.message : 'Couldn\'t load this show.'); });
    getJson<ITmdbTitleCard[]>(`/api/tmdb/tv/${encodeURIComponent(tmdbId)}/similar`).then(
      (rows) => { if (!cancelled) setSimilar({ id: tmdbId, rows }); },
      () => { if (!cancelled) setSimilar({ id: tmdbId, rows: [] }); },
    );
    return () => { cancelled = true; };
  }, [tmdbId]);

  if (failed) {
    return (
      <main className="px-10 pb-24 pt-14">
        <div className="text-sm text-text-2">Couldn’t load this show from TMDB. {failed}</div>
      </main>
    );
  }
  if (!data || data.id !== tmdbId) return <TitleDetailSkeleton kind="tv" />;
  const show = data.show;
  // In the library after all: the real page.
  if (show.libraryId !== null) return <Navigate to={`/tv/${show.libraryId}`} replace />;

  const similarRows = similar?.id === tmdbId ? similar.rows : null;
  const years = show.year
    ? (show.endYear && show.status === 'Ended' && show.endYear !== show.year ? `${show.year}–${show.endYear}` : show.status === 'Ended' ? String(show.year) : `${show.year}–`)
    : '';
  const meta = [
    years,
    show.seasonCount ? `${show.seasonCount} season${show.seasonCount === 1 ? '' : 's'}` : '',
    show.episodeCount ? `${show.episodeCount} episode${show.episodeCount === 1 ? '' : 's'}` : '',
  ];

  return (
    <div>
      <TitleHero
        kind="tv"
        kindLabel="Not in your library"
        title={show.title}
        posterUrl={show.posterUrl}
        credit={(
          <TitleCredit
            creators={show.creators}
            creatorLinks={show.creatorLinks}
            directors={show.directors}
            directorLinks={show.directorLinks}
            composers={show.composers}
          />
        )}
        meta={meta}
        rating={show.rating}
        scores={show.scores?.length ? show.scores : titleScoreChips(show.score)}
        genres={show.genres}
        playLabel=""
        trailerKey={show.trailerKey}
        synopsis={show.overview}
        cast={show.cast}
        find={<FindDownloadButton kind="tv" title={show.title} year={show.year} />}
      />

      <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
        <CastRow cast={show.cast || []} />

        {similarRows === null ? (
          <PosterRowSkeleton title="More like this" />
        ) : similarRows.length ? (
          <Row title="More like this">
            {similarRows.map((row) => (
              <PosterCard
                key={row.tmdbId}
                to={`/tv/tmdb/${row.tmdbId}`}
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
