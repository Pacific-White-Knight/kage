import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { PageShell } from '../components/PageShell';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { IAlbumCard, IMovieCard, ISeriesCard } from '../types';

export const SearchPage = () => {
  const [params] = useSearchParams();
  const initial = params.get('q') || '';
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<{ movies: IMovieCard[]; series: ISeriesCard[]; albums: IAlbumCard[] } | null>(null);

  const run = async (query: string) => {
    const next = query.trim();
    if (!next) {
      setResults({ movies: [], series: [], albums: [] });
      return;
    }
    setResults(await getJson(`/api/search?q=${encodeURIComponent(next)}`));
  };

  useEffect(() => {
    setQ(initial);
    if (initial) void run(initial);
  }, [initial]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void run(q);
  };

  return (
    <PageShell className="flex flex-col gap-12">
      <form className="flex h-12 max-w-xl items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-4 focus-within:border-accent" onSubmit={onSubmit}>
        <span className="text-text-3">⌕</span>
        <input
          className="min-w-0 flex-1 bg-transparent text-text-1 outline-none"
          placeholder="Search movies, shows, albums"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          autoFocus
        />
      </form>
      {results ? (
        <>
          <Row title="Movies" count={results.movies.length}>
            {results.movies.map((movie) => (
              <PosterCard key={movie.id} to={`/movies/${movie.id}`} title={movie.title} subtitle={movie.year ? String(movie.year) : ''} imageUrl={movie.posterUrl} />
            ))}
          </Row>
          <Row title="TV" count={results.series.length}>
            {results.series.map((row) => (
              <PosterCard key={row.id} to={`/tv/${row.id}`} title={row.title} subtitle={row.year ? String(row.year) : ''} imageUrl={row.posterUrl} />
            ))}
          </Row>
          <Row title="Albums" count={results.albums.length}>
            {results.albums.map((album) => (
              <AlbumCard key={album.id} to={`/music/albums/${album.id}`} title={album.title} artist={album.artistName} imageUrl={album.coverUrl} />
            ))}
          </Row>
        </>
      ) : null}
    </PageShell>
  );
};
