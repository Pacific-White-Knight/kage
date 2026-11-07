import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { PageShell } from '../components/PageShell';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { IAlbumCard, IMovieCard, ISeriesCard } from '../types';

interface IPersonResults {
  name: string;
  movies: IMovieCard[];
  series: ISeriesCard[];
}

/** Full search results (?q=…) or everything one person worked on (?person=…, from a People result). */
export const SearchPage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const initial = params.get('q') || '';
  const person = params.get('person') || '';
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<{ movies: IMovieCard[]; series: ISeriesCard[]; albums: IAlbumCard[] } | null>(null);
  const [credits, setCredits] = useState<IPersonResults | null>(null);

  useEffect(() => {
    setQ(initial);
    if (person) return;
    const next = initial.trim();
    if (!next) {
      setResults({ movies: [], series: [], albums: [] });
      return;
    }
    let cancelled = false;
    void getJson<{ movies: IMovieCard[]; series: ISeriesCard[]; albums: IAlbumCard[] }>(`/api/search?q=${encodeURIComponent(next)}`)
      .then((data) => { if (!cancelled) setResults(data); });
    return () => { cancelled = true; };
  }, [initial, person]);

  useEffect(() => {
    if (!person) {
      setCredits(null);
      return;
    }
    let cancelled = false;
    setCredits(null);
    void getJson<IPersonResults>(`/api/search/person?name=${encodeURIComponent(person)}`)
      .then((data) => { if (!cancelled) setCredits(data); });
    return () => { cancelled = true; };
  }, [person]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next = q.trim();
    navigate(next ? `/search?q=${encodeURIComponent(next)}` : '/search');
  };

  if (person) {
    return (
      <PageShell className="flex flex-col gap-12">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Person</div>
          <h1 className="mt-2 font-display text-[44px] font-bold leading-none tracking-[-0.025em]">{person}</h1>
        </div>
        {credits ? (
          <>
            <Row title="Movies" count={credits.movies.length}>
              {credits.movies.map((movie) => (
                <PosterCard key={movie.id} to={`/movies/${movie.id}`} title={movie.title} subtitle={movie.year ? String(movie.year) : ''} imageUrl={movie.posterUrl} />
              ))}
            </Row>
            <Row title="TV" count={credits.series.length}>
              {credits.series.map((row) => (
                <PosterCard key={row.id} to={`/tv/${row.id}`} title={row.title} subtitle={row.year ? String(row.year) : ''} imageUrl={row.posterUrl} />
              ))}
            </Row>
            {!credits.movies.length && !credits.series.length ? (
              <div className="text-sm text-text-2">Nothing in your libraries features {person}.</div>
            ) : null}
          </>
        ) : null}
      </PageShell>
    );
  }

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
              <AlbumCard key={album.id} to={`/music/albums/${album.id}`} title={album.title} artist={album.artistName} imageUrl={album.coverUrl} albumKind={album.albumKind} trackCount={album.trackCount} />
            ))}
          </Row>
        </>
      ) : null}
    </PageShell>
  );
};
