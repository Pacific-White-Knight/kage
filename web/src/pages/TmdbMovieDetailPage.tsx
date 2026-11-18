import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { getJson } from '../api';
import { CastRow } from '../components/CastRow';
import { TitleDetailSkeleton } from '../components/Skeleton';
import { TitleHero } from '../components/TitleHero';
import { runtimeLabel, titleScoreChips } from '../lib/format';
import { ITmdbMovieDetail } from '../types';

/**
 * A movie that isn't in the library (/movies/tmdb/:tmdbId, from a person's filmography): the
 * library movie page's hero and cast, filled from TMDB, with nothing to play.
 */
export const TmdbMovieDetailPage = () => {
  const { tmdbId } = useParams();
  const [data, setData] = useState<{ id: string; movie: ITmdbMovieDetail } | null>(null);
  const [failed, setFailed] = useState('');

  useEffect(() => {
    if (!tmdbId) return;
    let cancelled = false;
    setFailed('');
    getJson<ITmdbMovieDetail>(`/api/tmdb/movies/${encodeURIComponent(tmdbId)}`)
      .then((movie) => { if (!cancelled) setData({ id: tmdbId, movie }); })
      .catch((err: unknown) => { if (!cancelled) setFailed(err instanceof Error ? err.message : 'Couldn\'t load this movie.'); });
    return () => { cancelled = true; };
  }, [tmdbId]);

  if (failed) {
    return (
      <main className="px-10 pb-24 pt-14">
        <div className="text-sm text-text-2">Couldn't load this movie from TMDB. {failed}</div>
      </main>
    );
  }
  if (!data || data.id !== tmdbId) return <TitleDetailSkeleton kind="movie" />;
  const movie = data.movie;
  // In the library after all: the real page.
  if (movie.libraryId !== null) return <Navigate to={`/movies/${movie.libraryId}`} replace />;

  return (
    <div>
      <TitleHero
        kind="movie"
        kindLabel="Not in your library"
        title={movie.title}
        posterUrl={movie.posterUrl}
        credit={movie.directors?.length ? `Directed by ${movie.directors.join(', ')}` : ''}
        meta={[movie.year ? String(movie.year) : '', runtimeLabel(movie.runtime)]}
        rating={movie.rating}
        scores={movie.scores?.length ? movie.scores : titleScoreChips(movie.score)}
        genres={movie.genres}
        playLabel=""
        trailerUrl={movie.trailerKey ? `https://www.youtube.com/watch?v=${movie.trailerKey}` : null}
        synopsis={movie.overview}
        cast={movie.cast}
      />

      <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
        <CastRow cast={movie.cast} />
      </main>
    </div>
  );
};
