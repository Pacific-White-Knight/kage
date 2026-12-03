import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { deleteJson, getJson, putJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { AudioCard } from '../components/AudioCard';
import { audioPlayCollection } from '../lib/audio-play';
import { artSized } from '../lib/art';
import { useSpoken } from '../store/spoken';
import { ContinueCard } from '../components/ContinueCard';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { useAuth } from '../store/auth';
import { PosterCard } from '../components/PosterCard';
import { HomeSkeleton } from '../components/Skeleton';
import { Row } from '../components/Row';
import { heroBackdrop, progressRatio, qualityMeta, runtimeLabel, timeLeftLabel } from '../lib/format';
import { IAlbumCard, IAudioCollection, IAudioLibrary, IHistoryItem, IMovieCard, INewThisWeek, ISeriesCard } from '../types';

type HideKind = 'watched' | 'removed';

/**
 * The Continue watching hero's backdrop (the movie's, or the episode's series'), over the colour
 * gradient it replaces. Fades in once decoded; if it doesn't load, the gradient simply stays.
 * Keyed by src at the call site, so a new hero starts hidden again.
 *
 * The hero is ~3.5:1 and backdrops are 16:9: stretched full width, only half the picture's height
 * showed. So the image takes the right 70% (never narrower than its own 16:9 at the hero's
 * height), which shows ~3/4 of it, and its left edge fades out under the title.
 */
const HERO_IMG_WIDTH = 'max(70%, calc(min(44vh, 420px) * 16 / 9))';
const HERO_IMG_FADE = 'linear-gradient(to right, transparent 0%, #000 35%)';

const HeroBackdropImage = ({ src }: { src: string }) => {
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      // ~ the image's CSS width (see HERO_IMG_WIDTH); artSized adds screen density.
      src={artSized(src, Math.max(760, Math.round(window.innerWidth * 0.7)))}
      alt=""
      decoding="async"
      style={{ width: HERO_IMG_WIDTH, maskImage: HERO_IMG_FADE, WebkitMaskImage: HERO_IMG_FADE }}
      className={`absolute inset-y-0 right-0 h-full max-w-full object-cover object-[center_25%] transition-opacity duration-500 ${shown ? 'opacity-100' : 'opacity-0'}`}
      onLoad={() => setShown(true)}
      onError={() => setFailed(true)}
    />
  );
};

interface IContinueMenu {
  item: IHistoryItem;
  x: number;
  y: number;
}

interface IContinueToast {
  item: IHistoryItem;
  kind: HideKind;
}

interface IHome {
  continueWatching: IHistoryItem[];
  newThisWeek?: INewThisWeek[];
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
  if (item.itemKind === 'episode') return `/episodes/${item.itemId}`;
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

const MENU_W = 268;
const MENU_H = 334;

const detailLabel = (item: IHistoryItem) => {
  if (item.itemKind === 'episode') return 'Episode details';
  if (item.itemKind === 'movie') return 'Go to movie';
  return 'Go to album';
};

const watchedLabel = (item: IHistoryItem) => (
  item.itemKind === 'episode' ? 'Mark episode as watched' : 'Mark as watched'
);

/** Edit metadata from a Continue watching card: the movie, or the episode's show. */
type EditTarget = { kind: 'movie'; card: IMovieCard } | { kind: 'series'; card: ISeriesCard };

export const HomePage = () => {
  const navigate = useNavigate();
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [home, setHome] = useState<IHome | null>(null);
  const [hidden, setHidden] = useState<Record<string, HideKind>>({});
  const [menu, setMenu] = useState<IContinueMenu | null>(null);
  const [toast, setToast] = useState<IContinueToast | null>(null);
  const hideWait = useRef(Promise.resolve());
  const loadHome = () => getJson<IHome>('/api/home').then(setHome);
  const [listening, setListening] = useState<IAudioCollection[]>([]);
  const listeningId = useSpoken((s) => (s.playing ? s.collection?.id : null));
  const spokenSaved = useSpoken((s) => s.savedTick);

  // Audiobooks / radio in progress (Audio libraries), last played first.
  useEffect(() => {
    void getJson<IAudioLibrary>('/api/audio-library/collections').then((data) => {
      const byId = new Map(data.collections.map((row) => [row.id, row]));
      setListening(data.continueIds.map((id) => byId.get(id)).filter((row): row is IAudioCollection => Boolean(row)));
    }).catch(() => setListening([]));
  }, [spokenSaved]);

  useEffect(() => {
    void getJson<IHome>('/api/home').then(setHome);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!home) return <HomeSkeleton />;

  const watching = home.continueWatching.filter((item) => !hidden[item.id]);
  const hero = watching[0];
  const resume = hero ? continuePlayTo(hero) : '';
  const ratio = hero ? progressRatio(hero.playback.positionSeconds, hero.playback.durationSeconds) : 0;

  const openMenu = (item: IHistoryItem, el: HTMLElement | null, x?: number, y?: number) => {
    let mx = x ?? 0;
    let my = y ?? 0;
    if (el) {
      const box = el.getBoundingClientRect();
      mx = box.right - MENU_W;
      my = box.bottom + 6;
    }
    mx = Math.max(8, Math.min(mx, window.innerWidth - MENU_W - 8));
    if (my + MENU_H > window.innerHeight - 8) {
      my = Math.max(8, el ? el.getBoundingClientRect().top - MENU_H - 6 : (y ?? 0) - MENU_H);
    }
    setMenu({ item, x: mx, y: my });
  };

  const hideItem = (item: IHistoryItem, kind: HideKind) => {
    setMenu(null);
    setHidden((prev) => ({ ...prev, [item.id]: kind }));
    setToast({ item, kind });
    const request = kind === 'watched'
      ? putJson('/api/watched', { itemKind: item.itemKind, itemId: item.itemId, watched: true })
      : deleteJson(`/api/history/${item.id}`);
    hideWait.current = request.then(() => undefined, () => undefined);
    void request.then(() => loadHome()).catch(() => {
      setHidden((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setToast(null);
    });
  };

  const undoHide = () => {
    if (!toast) return;
    const item = toast.item;
    setHidden((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setToast(null);
    setHome((current) => {
      if (!current) return current;
      const exists = current.continueWatching.some((row) => row.itemKind === item.itemKind && row.itemId === item.itemId);
      if (exists) return current;
      return { ...current, continueWatching: [item, ...current.continueWatching] };
    });
    void hideWait.current.then(() => putJson('/api/progress', {
      itemKind: item.itemKind,
      itemId: item.itemId,
      positionSeconds: item.playback.positionSeconds,
      durationSeconds: item.playback.durationSeconds,
      watched: false,
    })).then(() => loadHome());
  };

  const go = (to: string) => {
    setMenu(null);
    navigate(to);
  };

  // History rows don't carry year / overview / rating: load the title, then open the editor.
  const editOpen = (item: IHistoryItem) => {
    setMenu(null);
    if (item.itemKind === 'movie') {
      void getJson<IMovieCard>(`/api/movies/${item.itemId}`).then((card) => setEditing({ kind: 'movie', card }));
    } else if (item.itemKind === 'episode' && item.seriesId) {
      void getJson<ISeriesCard>(`/api/series/${item.seriesId}`).then((card) => setEditing({ kind: 'series', card }));
    }
  };

  const playFromStart = (item: IHistoryItem) => {
    if (item.fileId && item.itemKind !== 'track') {
      go(`/play/${item.fileId}`);
      return;
    }
    go(continueDetailTo(item));
  };

  return (
    <div>
      {hero ? (
        <section className="relative min-h-[320px] overflow-hidden" style={{ height: 'min(44vh, 420px)' }}>
          <div className="absolute inset-0" style={{ background: heroBackdrop(hero.title, hero.itemKind === 'episode' ? 'tv' : 'movie') }} />
          {hero.backdropUrl ? <HeroBackdropImage key={hero.backdropUrl} src={hero.backdropUrl} /> : null}
          <div
            className="absolute inset-0"
            style={{ background: 'linear-gradient(90deg,#0B0B0D 0%,#0B0B0Dcc 32%,#0B0B0D00 65%),linear-gradient(0deg,#0B0B0D 0%,#0B0B0D00 40%)' }}
          />
          <div className="relative flex h-full flex-col justify-end px-10 pb-9">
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

      <main className="flex flex-col gap-12 px-10 pb-24 pt-6">
        {watching.length ? (
          <Row title="Continue watching" count={watching.length}>
            {watching.map((item) => (
              <ContinueCard
                key={item.id}
                to={continueDetailTo(item)}
                playTo={continuePlayTo(item)}
                title={item.title}
                meta={continueMeta(item)}
                imageUrl={item.stillUrl || item.backdropUrl || item.posterUrl}
                progress={progressRatio(item.playback.positionSeconds, item.playback.durationSeconds)}
                menuOpen={menu?.item.id === item.id}
                onMore={(event) => openMenu(item, event.currentTarget)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openMenu(item, null, event.clientX, event.clientY);
                }}
              />
            ))}
          </Row>
        ) : null}

        {listening.length ? (
          <Row title="Continue listening" count={listening.length} to="/audio">
            {listening.map((row) => (
              <AudioCard
                key={row.id}
                collection={row}
                playing={listeningId === row.id}
                onPlay={() => { void audioPlayCollection(row.id); }}
              />
            ))}
          </Row>
        ) : null}

        {home.newThisWeek?.length ? (
          <Row title="New this week" count={home.newThisWeek.length}>
            {home.newThisWeek.map((item) => (
              <ContinueCard
                key={`${item.seriesId}:${item.seasonNumber}:${item.episodeNumber}`}
                to={`/tv/${item.seriesId}`}
                title={item.seriesTitle}
                meta={[
                  `S${item.seasonNumber} · E${item.episodeNumber}`,
                  item.episodeTitle,
                  item.label,
                ].filter(Boolean).join(' · ')}
                imageUrl={item.backdropUrl || item.posterUrl}
                showPlay={false}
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
                albumKind={album.albumKind}
                trackCount={album.trackCount}
              />
            ))}
          </Row>
        ) : null}
      </main>

      {menu ? (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="fixed z-[41] flex w-[268px] flex-col rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]"
            style={{ left: menu.x, top: menu.y }}
          >
            <div className="mb-1.5 min-w-0 border-b border-line px-2.5 pb-2.5 pt-2">
              <div className="truncate text-[13px] font-medium">{menu.item.title}</div>
              <div className="mt-0.5 font-mono text-[11px] text-text-3">{continueMeta(menu.item)}</div>
            </div>
            {([
              { icon: '▶', label: 'Resume', run: () => go(continuePlayTo(menu.item)) },
              { icon: '↺', label: 'Play from beginning', run: () => playFromStart(menu.item) },
              { icon: 'ⓘ', label: detailLabel(menu.item), run: () => go(continueDetailTo(menu.item)) },
              ...(menu.item.itemKind === 'episode' && menu.item.seriesId
                ? [{ icon: '▤', label: 'Go to show', run: () => go(`/tv/${menu.item.seriesId}`) }]
                : []),
              ...(admin && (menu.item.itemKind === 'movie' || (menu.item.itemKind === 'episode' && menu.item.seriesId))
                ? [{ icon: '✎', label: menu.item.itemKind === 'episode' ? 'Edit show metadata' : 'Edit metadata', run: () => editOpen(menu.item) }]
                : []),
              { sep: true, icon: '✓', label: watchedLabel(menu.item), run: () => hideItem(menu.item, 'watched') },
              { icon: '×', label: 'Remove from Continue watching', run: () => hideItem(menu.item, 'removed') },
            ] as Array<{ icon: string; label: string; run: () => void; sep?: boolean }>).map((row) => (
              <div key={row.label}>
                {row.sep ? <div className="mx-1 my-1.5 h-px bg-line" /> : null}
                <button
                  type="button"
                  className="flex h-[34px] w-full items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 text-left text-sm text-text-1 hover:bg-[#26262D]"
                  onClick={row.run}
                >
                  <span className="w-4 text-center text-[13px] text-text-3">{row.icon}</span>
                  <span className="flex-1">{row.label}</span>
                </button>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {editing ? (
        <EditMetadataModal
          kind={editing.kind}
          id={editing.card.id}
          title={editing.card.title}
          year={editing.card.year}
          overview={editing.card.overview}
          rating={editing.card.rating}
          posterUrl={editing.card.posterUrl}
          backdropUrl={editing.card.backdropUrl}
          onClose={() => setEditing(null)}
          onDone={() => { void loadHome(); }}
        />
      ) : null}

      {toast ? (
        <div className="fixed bottom-7 left-1/2 z-[42] flex -translate-x-1/2 items-center gap-4 whitespace-nowrap rounded-[10px] border border-line bg-surface-2 py-2.5 pl-4 pr-3 text-sm shadow-[0_16px_40px_#00000099]">
          <span>
            {toast.kind === 'watched'
              ? `Marked “${toast.item.title}” as watched`
              : `Removed “${toast.item.title}” from Continue watching`}
          </span>
          <button
            type="button"
            className="rounded-md px-2 py-1 font-medium text-accent hover:bg-[#26262D]"
            onClick={undoHide}
          >
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
};
