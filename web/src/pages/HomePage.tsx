import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { ContinueCard } from '../components/ContinueCard';
import { PosterCard } from '../components/PosterCard';
import { HomeSkeleton } from '../components/Skeleton';
import { Row } from '../components/Row';
import { heroBackdrop, progressRatio, qualityMeta, runtimeLabel, timeLeftLabel } from '../lib/format';
import { IAlbumCard, IHistoryItem, IMovieCard, ISeriesCard } from '../types';

interface IHome {
  continueWatching: IHistoryItem[];
  recentlyAdded: { movies: IMovieCard[]; series: ISeriesCard[]; albums: IAlbumCard[] };
}

const continuePlayTo = (item: IHistoryItem) => {
  if (item.fileId && item.itemKind !== 'track') {
    const start = Math.floor(item.playback.positionSeconds || 0);
    return start > 8 ? `/play/${item.fileId}?start=${start}` : `/play/${item.fileId}`;
  }
  if (item.itemKind === 'movie') return `/movies/${item.itemId}`;
  if (item.itemKind === 'episode') return item.seriesId ? `/tv/${item.seriesId}` : '/tv';
  return '/music';
};

const continueDetailTo = (item: IHistoryItem) => {
  if (item.itemKind === 'movie') return `/movies/${item.itemId}`;
  if (item.itemKind === 'episode') return item.seriesId ? `/tv/${item.seriesId}` : '/tv';
  return '/music';
};

const continueMeta = (item: IHistoryItem) => {
  const left = timeLeftLabel(item.playback.positionSeconds, item.playback.durationSeconds);
  if (item.itemKind === 'episode' && item.seasonNumber != null) {
    return [`S${item.seasonNumber}`, `E${item.episodeNumber}`, left].filter(Boolean).join(' · ');
  }
  return left;
};

const heroSubtitle = (item: IHistoryItem) => {
  if (item.itemKind === 'episode' && item.seasonNumber != null) {
    return `S${item.seasonNumber} · E${item.episodeNumber}${item.episodeTitle ? ` — ${item.episodeTitle}` : ''}`;
  }
  return '';
};

const heroMeta = (item: IHistoryItem) => {
  const bits = [
    item.year ? String(item.year) : '',
    item.rating || '',
    runtimeLabel(item.runtime),
    qualityMeta(item.quality, item.hdr),
  ].filter(Boolean);
  return bits.join(' · ');
};

export const HomePage = () => {
  const [home, setHome] = useState<IHome | null>(null);
  useEffect(() => {
    void getJson<IHome>('/api/home').then(setHome);
  }, []);
  if (!home) return <HomeSkeleton />;

  const hero = home.continueWatching[0];
  const resume = hero ? continuePlayTo(hero) : '';
  const ratio = hero ? progressRatio(hero.playback.positionSeconds, hero.playback.durationSeconds) : 0;

  return (
    <div>
      {hero ? (
        <section className="relative min-h-[420px] overflow-hidden" style={{ height: 'min(62vh, 560px)' }}>
          <div className="absolute inset-0" style={{ background: heroBackdrop(hero.title, hero.itemKind === 'episode' ? 'tv' : 'movie') }} />
          <div
            className="absolute inset-0"
            style={{ background: 'linear-gradient(90deg,#0B0B0D 0%,#0B0B0Dcc 32%,#0B0B0D00 65%),linear-gradient(0deg,#0B0B0D 0%,#0B0B0D00 40%)' }}
          />
          <div className="relative mx-auto flex h-full max-w-[1440px] flex-col justify-end px-10 pb-14">
            <div className="mb-3.5 font-mono text-xs uppercase tracking-[0.08em] text-accent">Continue watching</div>
            <h1 className="mb-3.5 font-display text-[clamp(44px,6vw,76px)] font-bold leading-[0.95] tracking-[-0.03em]">{hero.title}</h1>
            <div className="mb-1.5 text-base text-text-1">{heroSubtitle(hero)}</div>
            <div className="mb-6 font-mono text-xs text-text-2">{heroMeta(hero)}</div>
            <div className="mb-7 flex max-w-[420px] items-center gap-3.5">
              <div className="h-1 flex-1 rounded-sm bg-white/15">
                <div className="h-full rounded-sm bg-accent" style={{ width: `${Math.round(ratio * 100)}%` }} />
              </div>
              <span className="whitespace-nowrap font-mono text-xs text-text-2">
                {timeLeftLabel(hero.playback.positionSeconds, hero.playback.durationSeconds)}
              </span>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                to={resume}
                className="inline-flex h-12 items-center gap-2.5 whitespace-nowrap rounded-lg bg-accent px-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover hover:text-accent-on"
              >
                ▶ Resume
              </Link>
              <Link
                to={continueDetailTo(hero)}
                className="inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-white/[0.12] px-[22px] text-[15px] font-medium text-text-1 backdrop-blur-sm hover:bg-white/[0.18] hover:text-text-1"
              >
                {hero.itemKind === 'episode' ? 'Episode details' : 'Details'}
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      <main className="mx-auto flex max-w-[1440px] flex-col gap-12 px-10 pb-24 pt-10">
        {home.continueWatching.length ? (
          <Row title="Continue watching" count={home.continueWatching.length}>
            {home.continueWatching.map((item) => (
              <ContinueCard
                key={item.id}
                to={continuePlayTo(item)}
                title={item.title}
                meta={continueMeta(item)}
                imageUrl={item.stillUrl || item.backdropUrl || item.posterUrl}
                progress={progressRatio(item.playback.positionSeconds, item.playback.durationSeconds)}
              />
            ))}
          </Row>
        ) : null}

        {home.recentlyAdded.movies.length ? (
          <Row title="Recently added movies" to="/movies">
            {home.recentlyAdded.movies.map((movie) => (
              <PosterCard
                key={movie.id}
                to={`/movies/${movie.id}`}
                title={movie.title}
                subtitle={movie.year ? String(movie.year) : ''}
                imageUrl={movie.posterUrl}
                watched={movie.watched}
              />
            ))}
          </Row>
        ) : null}

        {home.recentlyAdded.series.length ? (
          <Row title="Recently added TV" to="/tv">
            {home.recentlyAdded.series.map((row) => (
              <PosterCard
                key={row.id}
                to={`/tv/${row.id}`}
                title={row.title}
                subtitle={[
                  row.seasonCount ? `S${row.seasonCount}` : '',
                  row.episodeCount ? `${row.episodeCount} episode${row.episodeCount === 1 ? '' : 's'}` : '',
                ].filter(Boolean).join(' · ')}
                imageUrl={row.posterUrl}
                unwatchedCount={row.unwatchedCount}
              />
            ))}
          </Row>
        ) : null}

        {home.recentlyAdded.albums.length ? (
          <Row title="Recently played music" to="/music">
            {home.recentlyAdded.albums.map((album) => (
              <AlbumCard
                key={album.id}
                to={`/music/albums/${album.id}`}
                title={album.title}
                artist={album.artistName}
                imageUrl={album.coverUrl}
              />
            ))}
          </Row>
        ) : null}
      </main>
    </div>
  );
};
