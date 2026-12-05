import type { IHistoryItem, IMovieCard, ISeriesCard } from '@kage/shared';
import { go } from '../app/router';
import { api } from '../app/session';
import { fade, glow, img } from '../lib/art';
import { epCode, leftText, minutes } from '../lib/format';
import { playHistory, playLive, progressOf } from '../lib/play';
import { useQuery } from '../lib/query';
import { ChannelTile } from '../ui/ChannelTile';
import { PlayIcon } from '../ui/icons';
import { Btn, Failed, Loading, PosterCard, Row, SquareCard, WideCard } from '../ui/parts';
import { ScreenProps } from './types';

const historySub = (item: IHistoryItem) => {
  const left = leftText(item.playback.positionSeconds, item.playback.durationSeconds);
  if (item.itemKind === 'episode') return [epCode(item.seasonNumber, item.episodeNumber), item.episodeTitle].filter(Boolean).join(' · ');
  return left || item.subtitle;
};

/** The hero: what you were last watching, else the newest movie. */
const Hero = ({ item, movie, show }: { item?: IHistoryItem; movie?: IMovieCard; show?: ISeriesCard }) => {
  const title = item?.title ?? movie?.title ?? show?.title ?? '';
  const backdrop = item?.backdropUrl ?? movie?.backdropUrl ?? show?.backdropUrl ?? null;
  const overview = item?.overview ?? movie?.overview ?? show?.overview ?? '';
  const kicker = item ? 'Continue watching' : movie ? 'Recently added' : 'New in TV';
  const meta = item
    ? [item.year, item.itemKind === 'episode' ? historySub(item) : minutes(item.runtime), item.rating].filter(Boolean).join(' · ')
    : movie ? [movie.year, minutes(movie.runtime), movie.rating].filter(Boolean).join(' · ')
      : show ? [show.year, show.seasonCount ? `${show.seasonCount} seasons` : '', show.rating].filter(Boolean).join(' · ') : '';
  const open = () => {
    if (item) {
      if (item.itemKind === 'movie') go('movie', { id: item.itemId });
      else if (item.seriesId) go('show', { id: item.seriesId });
      else playHistory(item);
    } else if (movie) go('movie', { id: movie.id });
    else if (show) go('show', { id: show.id });
  };
  const play = () => (item ? playHistory(item) : open());
  const backdropUrl = img(backdrop, 1920);
  return (
    <section style={{ position: 'relative', height: 720 }}>
      {/* Masked into the page (see TitleHero). */}
      <div style={{ position: 'absolute', inset: 0, background: glow(title), ...fade(['linear-gradient(90deg,#00000026 0%,#00000040 30%,#000 64%)', 'linear-gradient(0deg,#0000 0%,#000 45%)']) }}>
        {backdropUrl ? <img src={backdropUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : null}
      </div>
      <div style={{ position: 'absolute', left: 'var(--pad)', bottom: 64, width: 900, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div className="kicker">{kicker}</div>
        <h1 className="display clamp2" style={{ margin: 0, fontSize: 112, lineHeight: 0.95, letterSpacing: '-0.03em' }}>{title}</h1>
        {meta ? <div className="mono t2" style={{ fontSize: 22 }}>{meta}</div> : null}
        {overview ? <p className="clamp3 t2" style={{ margin: 0, fontSize: 26, lineHeight: 1.45 }}>{overview}</p> : null}
        <div style={{ display: 'flex', gap: 20, marginTop: 12 }}>
          <Btn k="hero-play" auto primary icon={<PlayIcon size={24} />} onOk={play}>
            {item ? (item.itemKind === 'episode' ? `Resume ${epCode(item.seasonNumber, item.episodeNumber)}` : 'Resume') : 'Play'}
          </Btn>
          <Btn k="hero-info" onOk={open}>More info</Btn>
        </div>
      </div>
    </section>
  );
};

export const HomeScreen = (_props: ScreenProps<'home'>) => {
  const home = useQuery('home', () => api.home(), { staleMs: 20_000 });
  const live = useQuery('live:channels', () => api.liveChannels(), { staleMs: 60_000 });

  if (home.loading) return <Loading />;
  if (!home.data) return <Failed message={home.error} retry={() => void home.reload()} />;
  const { continueWatching, recentlyAdded } = home.data;
  const now = Date.now();
  const onNow = (live.data?.channels ?? []).filter((c) => !c.hidden && c.now && c.now.stop > now).slice(0, 12);

  return (
    <div className="layer" data-scroll="y" data-st="112" data-pad="56" style={{ overflow: 'hidden' }}>
      <Hero item={continueWatching[0]} movie={recentlyAdded.movies[0]} show={recentlyAdded.series[0]} />

      {continueWatching.length ? (
        <Row title="Continue watching" first>
          {continueWatching.map((item) => (
            <WideCard
              key={item.id}
              k={`cw-${item.id}`}
              title={item.title}
              sub={historySub(item)}
              src={item.stillUrl || item.backdropUrl || item.posterUrl}
              progress={progressOf(item.playback)}
              onOk={() => playHistory(item)}
            />
          ))}
        </Row>
      ) : null}

      {onNow.length ? (
        <Row title="On now">
          {onNow.map((c) => (
            <WideCard
              key={c.id}
              k={`on-${c.id}`}
              title={c.now!.headline || c.now!.title}
              sub={`${c.name} · ${Math.max(1, Math.round((c.now!.stop - now) / 60_000))} min left`}
              seed={c.name}
              onOk={() => playLive(c.id)}
              overlay={<div style={{ position: 'absolute', left: 14, top: 14 }}><ChannelTile channel={c} width={120} height={68} radius={8} fontSize={20} /></div>}
            />
          ))}
        </Row>
      ) : null}

      {recentlyAdded.movies.length ? (
        <Row title="Recently added movies">
          {recentlyAdded.movies.map((m) => (
            <PosterCard key={m.id} k={`hm-${m.id}`} title={m.title} sub={m.year ?? ''} src={m.posterUrl} onOk={() => go('movie', { id: m.id })} />
          ))}
        </Row>
      ) : null}

      {recentlyAdded.series.length ? (
        <Row title="TV shows">
          {recentlyAdded.series.map((s) => (
            <PosterCard key={s.id} k={`hs-${s.id}`} title={s.title} sub={s.year ?? ''} src={s.posterUrl} onOk={() => go('show', { id: s.id })} />
          ))}
        </Row>
      ) : null}

      {recentlyAdded.albums.length ? (
        <Row title="New music" style={{ paddingBottom: 120 }}>
          {recentlyAdded.albums.map((a) => (
            <SquareCard key={a.id} k={`ha-${a.id}`} title={a.title} sub={a.artistName} src={a.coverUrl} onOk={() => go('album', { id: a.id })} />
          ))}
        </Row>
      ) : <div style={{ height: 120 }} />}
    </div>
  );
};
