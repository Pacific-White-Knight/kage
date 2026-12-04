import { useVirtualizer } from '@tanstack/react-virtual';
import { MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getJson, putJson } from '../api';
import { ChannelLogo, ChevronIcon, FilterChip, LiveBadge, PauseIcon, PlayIcon, SearchIcon } from '../components/live/live-bits';
import {
  CHANNEL_W, episodeLabel, GRID_ROW_H, GUIDE_HEADER_H, kindLabel, minutesLeft, programAt, programsFrom, programTitle, PX_PER_MIN, slotStart,
  SLOT_MS, spanProgress, timeLabel,
} from '../components/live/live-format';
import { GuideGrid, IProgramInfo, ProgramPopover, programInfoAt, sourceShort } from '../components/live/LiveGuide';
import { ILiveNow, LivePlayer } from '../components/live/LivePlayer';
import { ConflictToast, RecordButtons, RecordingsView } from '../components/live/LiveRecord';
import { useLiveStream } from '../components/live/useLiveStream';
import { BLOCK_MS, BLOCKS, useProgramCache } from '../components/live/useProgramCache';
import { looksLikeEpisode, useRecordings } from '../components/live/useRecordings';
import { useAuth } from '../store/auth';
import { useMusic } from '../store/music';
import { useSpoken } from '../store/spoken';
import { useVideoDock } from '../store/video-dock';
import { isBoolean, useViewState } from '../store/views';
import { ILiveTvChannel, ILiveTvChannels, ILiveTvProgram } from '../types';

const REFETCH_MS = 5 * 60_000;
/** Past this, the guide starts again from the current half hour (and its programs reload). */
const REBASE_MS = 3 * 3600_000;
const LAST_CHANNEL_KEY = 'mn.livetv.channel';
const isString = (value: unknown) => typeof value === 'string';
/** The guide opens half an hour before the current one, so what just ended is still there. */
const originFor = (ms: number) => slotStart(ms) - SLOT_MS;

const tuneOthersOff = () => {
  useMusic.getState().setPlaying(false);
  useSpoken.getState().setPlaying(false);
  useVideoDock.getState().close();
};

const typing = (target: EventTarget | null) => target instanceof HTMLElement
  && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable);

export const LiveTvPage = () => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [list, setList] = useState<ILiveTvChannels | null>(null);
  const [loadError, setLoadError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [origin, setOrigin] = useState(() => originFor(Date.now()));
  const [channelId, setChannelId] = useState<string | null>(() => window.localStorage.getItem(LAST_CHANNEL_KEY));
  const [started, setStarted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [info, setInfo] = useState<IProgramInfo | null>(null);
  const [query, setQuery] = useState('');
  const [blockSpan, setBlockSpan] = useState<[number, number]>([0, 1]);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  /** The now line is scrolled out of sight (the guide offers a way back). */
  const [away, setAway] = useState(false);
  /** The guide's vertical scrollbar width (0 where scrollbars overlay), so the filters end where the grid does. */
  const [gutter, setGutter] = useState(0);
  const [genreFilter, setGenreFilter] = useViewState<string>('live.genre', 'all', isString);
  const [favOnly, setFavOnly] = useViewState<boolean>('live.favorites', false, isBoolean);
  const [sourceFilter, setSourceFilter] = useViewState<string>('live.source', 'all', isString);
  const [bigPlayer, setBigPlayer] = useViewState<boolean>('live.big', false, isBoolean);
  const [heroOpen, setHeroOpen] = useViewState<boolean>('live.hero', window.innerHeight >= 640, isBoolean);
  const recordings = useRecordings();
  /** The guide, or the Recordings tab (#recordings, so it survives a reload). */
  const [view, setView] = useState<'guide' | 'recordings'>(() => (window.location.hash === '#recordings' ? 'recordings' : 'guide'));
  const [recTab, setRecTab] = useState<'recorded' | 'scheduled'>('recorded');
  const pickView = useCallback((next: 'guide' | 'recordings') => {
    window.history.replaceState(window.history.state, '', next === 'recordings' ? '#recordings' : window.location.pathname + window.location.search);
    setView(next);
    setInfo(null);
  }, []);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Larger / smaller player: the panel beside it re-wraps at once, so it fades back in rather
  // than jumping while the player zooms (LivePlayer).
  const heroPanelRef = useRef<HTMLDivElement | null>(null);
  const panelBig = useRef(bigPlayer);
  useLayoutEffect(() => {
    if (panelBig.current === bigPlayer) return;
    panelBig.current = bigPlayer;
    heroPanelRef.current?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' });
  }, [bigPlayer]);
  const { cache, want, blockOf } = useProgramCache(origin, list?.guideVersion ?? '');

  const loadChannels = useCallback(async () => {
    try {
      setList(await getJson<ILiveTvChannels>('/api/livetv/channels'));
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the channels');
    }
  }, []);

  useEffect(() => {
    void loadChannels();
    const refetch = window.setInterval(() => {
      if (Date.now() - origin > REBASE_MS) setOrigin(originFor(Date.now()));
      void loadChannels();
    }, REFETCH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      window.clearInterval(refetch);
      window.clearInterval(tick);
    };
  }, [loadChannels, origin]);

  // Channels shown: source, genre, favorites and search.
  const sourceNames = useMemo(() => new Map((list?.sources ?? []).map((source) => [source.id, sourceShort(source.name)])), [list]);
  // The dropdown lists providers as the rows name them: "Pluto TV" covers Pluto TV · Canada and · United States.
  const sourceOptions = useMemo(() => [...new Set(sourceNames.values())], [sourceNames]);
  const activeSource = sourceFilter !== 'all' && sourceOptions.includes(sourceFilter) ? sourceFilter : 'all';
  const allChannels = useMemo(
    () => (list?.channels ?? []).filter((channel) => activeSource === 'all' || sourceNames.get(channel.sourceId) === activeSource),
    [list, sourceNames, activeSource],
  );
  const genres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const channel of allChannels) if (channel.group) counts.set(channel.group, (counts.get(channel.group) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name]) => name);
  }, [allChannels]);
  const activeGenre = genreFilter !== 'all' && genres.includes(genreFilter) ? genreFilter : 'all';
  const channels = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allChannels.filter((channel) => (activeGenre === 'all' || channel.group === activeGenre)
      && (!favOnly || channel.favorite)
      && (!needle || channel.name.toLowerCase().includes(needle) || (channel.now ? `${channel.now.title} ${channel.now.headline}`.toLowerCase().includes(needle) : false)));
  }, [allChannels, activeGenre, favOnly, query]);

  const channelById = useMemo(() => new Map((list?.channels ?? []).map((channel) => [channel.id, channel])), [list]);
  // The channel in the hero: the one picked, else the last watched, else the first in the guide.
  const current = (channelId ? channelById.get(channelId) : undefined) ?? channels[0] ?? list?.channels[0] ?? null;
  const stream = useLiveStream(video, started && current ? current.id : null, current?.stream ?? 'hls');

  const rows = useVirtualizer({
    count: channels.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => GRID_ROW_H,
    overscan: 6,
    paddingStart: GUIDE_HEADER_H,
  });

  // Programs for the rows and hours on screen, once the scrolling settles for a moment.
  const items = rows.getVirtualItems();
  const nowBlock = blockOf(now);
  const visibleIds = items.map((item) => channels[item.index]?.id).filter(Boolean) as string[];
  const visibleBlocks = Array.from({ length: blockSpan[1] - blockSpan[0] + 1 }, (_, index) => blockSpan[0] + index);
  const wantKey = `${visibleIds.join(',')}|${visibleBlocks.join('-')}|${origin}`;
  useEffect(() => {
    const timer = window.setTimeout(() => want(visibleIds, visibleBlocks), 120);
    return () => window.clearTimeout(timer);
  }, [wantKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (current) want([current.id], [nowBlock, nowBlock + 1]);
  }, [current?.id, nowBlock, want]); // eslint-disable-line react-hooks/exhaustive-deps

  const onGuideScroll = () => {
    setInfo(null);
    const el = scrollRef.current;
    if (!el) return;
    const blockPx = (BLOCK_MS / 60_000) * PX_PER_MIN;
    const first = Math.max(0, Math.floor(el.scrollLeft / blockPx));
    const last = Math.min(BLOCKS - 1, Math.floor((el.scrollLeft + el.clientWidth - CHANNEL_W) / blockPx));
    setBlockSpan((prev) => (prev[0] === first && prev[1] === last ? prev : [first, last]));
    const nowX = ((Date.now() - origin) / 60_000) * PX_PER_MIN;
    setAway(nowX < el.scrollLeft + 20 || nowX > el.scrollLeft + el.clientWidth - CHANNEL_W - 20);
  };

  const jumpNow = useCallback((smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ left: Math.max(0, ((Date.now() - origin) / 60_000 - 20) * PX_PER_MIN), behavior: smooth ? 'smooth' : 'auto' });
  }, [origin]);

  // Opening the guide (and every new start): now near the left, the playing channel in view.
  const placed = useRef('');
  useEffect(() => {
    if (!list || placed.current === `${origin}`) return;
    placed.current = `${origin}`;
    window.requestAnimationFrame(() => {
      jumpNow(false);
      const at = current ? channels.findIndex((channel) => channel.id === current.id) : -1;
      if (at > 2) rows.scrollToIndex(at, { align: 'center' });
      onGuideScroll();
    });
  }, [list, origin]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const measure = () => setGutter(el.offsetWidth - el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [list]);

  const tune = useCallback((id: string) => {
    tuneOthersOff();
    setChannelId(id);
    setStarted(true);
    setInfo(null);
    window.localStorage.setItem(LAST_CHANNEL_KEY, id);
  }, []);

  const step = useCallback((by: number) => {
    if (!channels.length) return;
    const at = current ? channels.findIndex((channel) => channel.id === current.id) : -1;
    const index = at < 0 ? 0 : (at + by + channels.length) % channels.length;
    tune(channels[index].id);
    rows.scrollToIndex(index, { align: 'auto' });
  }, [channels, current, rows, tune]);

  const start = useCallback(() => {
    if (!current) return;
    tune(current.id);
  }, [current, tune]);

  const favoriteToggle = async (channel: ILiveTvChannel) => {
    const favorite = !channel.favorite;
    setList((prev) => (prev ? { ...prev, channels: prev.channels.map((item) => (item.id === channel.id ? { ...item, favorite } : item)) } : prev));
    try {
      await putJson(`/api/livetv/channels/${encodeURIComponent(channel.id)}/favorite`, { favorite });
    } catch {
      void loadChannels();
    }
  };

  const hide = async (channel: ILiveTvChannel) => {
    setInfo(null);
    await putJson(`/api/livetv/channels/${encodeURIComponent(channel.id)}`, { hidden: true });
    if (current?.id === channel.id) setStarted(false);
    await loadChannels();
  };

  // The hero's program, as far as recording goes (the guide's, else what the channel list said).
  const heroAiring = current ? programAt(cache.sorted.get(current.id), now) : null;
  const heroBrief = current?.now && current.now.start <= now && current.now.stop > now ? current.now : null;
  const heroRec = useMemo(
    () => heroAiring ?? (heroBrief ? { start: heroBrief.start, stop: heroBrief.stop, title: heroBrief.title } : null),
    [heroAiring, heroBrief],
  );
  const heroMark = recordings.markOf(current?.id ?? '', heroRec);
  const recordHero = useCallback(() => {
    if (current && heroRec && heroRec.stop > Date.now()) void recordings.toggle(current.id, heroRec);
  }, [current, heroRec, recordings]);

  // Keys: ↑ ↓ channels, ← → back 10 s / forward 30 s, Space play / pause, R record, M mute,
  // T larger player, F full screen, Esc back.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'ArrowUp') { event.preventDefault(); step(-1); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); step(1); }
      else if (event.key === 'ArrowLeft' && started) { event.preventDefault(); stream.seekBy(-10); }
      else if (event.key === 'ArrowRight' && started) { event.preventDefault(); stream.seekBy(30); }
      else if (event.key === 'r' || event.key === 'R') recordHero();
      else if (event.key === 'Escape' && fullscreen && !info) setFullscreen(false);
      else if (event.key === 'f' || event.key === 'F') { if (current) setFullscreen((on) => !on); }
      else if (event.key === 'm' || event.key === 'M') stream.toggleMute();
      else if ((event.key === 't' || event.key === 'T') && !fullscreen) setBigPlayer(!bigPlayer);
      else if (event.key === ' ') {
        event.preventDefault();
        if (started) stream.togglePause();
        else start();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, fullscreen, info, current, started, stream, start, bigPlayer, setBigPlayer, recordHero]);

  const onInfo = (event: MouseEvent<HTMLElement>, channel: ILiveTvChannel, program: ILiveTvProgram) => setInfo(programInfoAt(event, channel, program));

  // The hero's program: from the loaded guide, else the "now" the channel list came with.
  const currentList = current ? cache.sorted.get(current.id) : undefined;
  const airing = programAt(currentList, now);
  const brief = current?.now && current.now.start <= now && current.now.stop > now ? current.now : null;
  const heroProgram: ILiveNow | null = airing
    ? { start: airing.start, stop: airing.stop, title: programTitle(airing), episode: episodeLabel(airing) }
    : brief ? { start: brief.start, stop: brief.stop, title: brief.headline || brief.title, episode: null } : null;
  const upNext = programsFrom(currentList, heroProgram?.stop ?? now, 3);
  const kind = airing ? kindLabel(airing.category) : null;
  const paused = started && stream.paused;
  const infoNow = info ? programAt(cache.sorted.get(info.channel.id), now) : null;
  const sourceName = (id: string) => list?.sources.find((source) => source.id === id)?.name ?? '';

  if (!list) {
    return <div className="mx-auto max-w-page px-10 py-10 text-sm text-text-3">{loadError || 'Loading channels…'}</div>;
  }

  if (!list.sources.length || !list.channels.length || !current) {
    return (
      <div className="mx-auto flex max-w-[640px] flex-col items-center px-10 py-24 text-center">
        <h1 className="m-0 font-display text-[32px] font-bold tracking-[-0.015em]">Live TV</h1>
        <p className="mt-3 text-sm text-text-2">
          {list.sources.length
            ? 'The channels are still loading. This takes a minute the first time.'
            : admin ? 'Add free channels from Pluto TV, Plex or your own playlist to watch live TV with a guide.' : 'No live TV channels yet. An admin can add them in Settings.'}
        </p>
        {admin && !list.sources.length ? (
          <Link to={{ pathname: '/settings', hash: 'livetv' }} className="mt-6 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-on hover:bg-accent-hover">Add channels</Link>
        ) : null}
        {list.sources.length ? (
          <button type="button" className="mt-6 rounded-lg bg-surface-3 px-5 py-2.5 text-sm font-medium hover:bg-line" onClick={() => { void loadChannels(); }}>Check again</button>
        ) : null}
      </div>
    );
  }

  const iconButton = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-surface-2';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Hero: the player and what's on. Closed, it stays mounted (hidden) so the channel keeps playing. */}
      <section className={heroOpen || fullscreen ? 'flex shrink-0 items-stretch gap-9 border-b border-surface-2 px-10 py-6' : 'hidden'}>
        <LivePlayer
          setVideo={setVideo}
          stream={stream}
          started={started}
          fullscreen={fullscreen}
          big={bigPlayer}
          onBig={() => setBigPlayer(!bigPlayer)}
          channel={current}
          program={heroProgram}
          now={now}
          onStart={start}
          onFullscreen={setFullscreen}
          onStep={step}
          recording={heroMark.recording}
        />
        <div ref={heroPanelRef} className="relative min-w-0 flex-1">
          <div className="absolute inset-0 flex flex-col overflow-hidden">
            <div className="flex shrink-0 items-center gap-3">
              <ChannelLogo channel={current} size="hero" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{current.name}</div>
                <div className="mt-[3px] font-mono text-[11px] text-text-3">{sourceName(current.sourceId)}</div>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title={current.favorite ? 'Remove from favorites' : 'Add to favorites'}
                  className={`${iconButton} text-base`}
                  style={{ color: current.favorite ? '#E8BC5A' : '#85837D' }}
                  onClick={() => { void favoriteToggle(current); }}
                >
                  ★
                </button>
                <button type="button" title="Previous channel (↑)" className={`${iconButton} text-[#D6D3CC]`} onClick={() => step(-1)}><ChevronIcon up /></button>
                <button type="button" title="Next channel (↓)" className={`${iconButton} text-[#D6D3CC]`} onClick={() => step(1)}><ChevronIcon up={false} /></button>
                <div className="mx-1.5 h-5 w-px bg-line" />
                <button type="button" className="flex h-9 items-center rounded-lg px-3 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => setHeroOpen(false)}>Hide player</button>
              </div>
            </div>

            <h1
              className="mb-2 shrink-0 font-display font-bold leading-[1.05] tracking-[-0.025em]"
              style={{ fontSize: 'clamp(26px, 4.2vh, 40px)', marginTop: 'clamp(12px, 2.6vh, 28px)', textWrap: 'balance' }}
            >
              {heroProgram?.title ?? current.name}
            </h1>
            {heroProgram?.episode ? <div className="mb-3.5 shrink-0 text-base text-[#D6D3CC]">{heroProgram.episode}</div> : null}
            {heroProgram ? (
              <div className="mb-4 flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2 font-mono text-xs text-text-2">
                <span className="whitespace-nowrap">{timeLabel(heroProgram.start)} – {timeLabel(heroProgram.stop)}</span>
                <div className="h-1 w-[140px] rounded-sm bg-surface-3"><div className="h-full rounded-sm bg-accent" style={{ width: `${spanProgress(heroProgram, now) * 100}%` }} /></div>
                <span className="whitespace-nowrap">{minutesLeft(heroProgram, now)}</span>
                {kind ? <span className="whitespace-nowrap rounded border border-[#4A4943] px-1.5 py-px text-text-1">{kind}</span> : null}
              </div>
            ) : (
              <p className="mb-4 mt-0 text-sm text-text-3">No guide information for this channel.</p>
            )}
            {heroRec ? (
              <div className="mb-4 shrink-0">
                <RecordButtons
                  mark={heroMark}
                  live
                  canSeries={heroAiring ? looksLikeEpisode(heroAiring) : false}
                  onRecord={recordHero}
                  onSeries={() => { void recordings.seriesToggle(current.id, heroRec); }}
                />
              </div>
            ) : null}
            {/* Wraps into a hidden column what doesn't fit, so the hero never scrolls. */}
            <div className="flex min-h-0 flex-1 flex-col flex-wrap content-start overflow-hidden">
              <div className="h-0 w-full shrink-0" />
              {airing?.desc ? (
                <p className="m-0 mb-4 line-clamp-3 w-full max-w-[640px] shrink-0 text-[15px] leading-[1.55] text-text-2" style={{ textWrap: 'pretty' }}>{airing.desc}</p>
              ) : null}
              {upNext.length ? (
                <div className="mt-auto w-full shrink-0">
                  <div className="flex h-6 items-start font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Up next</div>
                </div>
              ) : null}
              {upNext.map((program) => (
                <div key={program.start} className="flex h-8 w-full min-w-0 shrink-0 items-center gap-3.5 border-t border-surface-2">
                  <span className="w-[68px] shrink-0 font-mono text-xs text-text-2">{timeLabel(program.start)}</span>
                  <span className={`whitespace-nowrap text-sm ${program.muted ? 'text-text-3' : ''}`}>{programTitle(program)}</span>
                  <span className="min-w-0 truncate text-[13px] text-text-3">{episodeLabel(program)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {!heroOpen ? (
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-surface-2 px-10">
          {started ? <LiveBadge paused={paused} /> : null}
          <span className="whitespace-nowrap text-sm text-text-2">{current.name}</span>
          {heroProgram ? (
            <>
              <span className="text-[#4A4943]">·</span>
              <span className="min-w-0 truncate text-sm font-medium">{heroProgram.title}</span>
            </>
          ) : null}
          <button
            type="button"
            title={paused || !started ? 'Play (Space)' : 'Pause (Space)'}
            className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-text-1 text-bg"
            onClick={started ? stream.togglePause : start}
          >
            {paused || !started ? <PlayIcon size={14} /> : <PauseIcon size={14} />}
          </button>
          <button type="button" className="flex h-8 shrink-0 items-center rounded-lg px-3 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => setHeroOpen(true)}>Show player</button>
        </div>
      ) : null}

      {/* Guide / Recordings, and the guide's filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 py-3.5 pl-10" style={{ paddingRight: view === 'guide' ? gutter : 40 }}>
        <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-surface-1 p-[3px]">
          {(['guide', 'recordings'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-medium"
              style={{ background: view === value ? '#F2F0EB' : 'transparent', color: view === value ? '#0B0B0D' : '#D6D3CC' }}
              onClick={() => pickView(value)}
            >
              {value === 'guide' ? 'Guide' : 'Recordings'}
              {value === 'recordings' && recordings.activeCount ? (
                <span
                  className="rounded-full px-1.5 font-mono text-[11px] leading-[17px]"
                  style={{ background: recordings.hasConflicts ? '#FF6369' : view === value ? '#0B0B0D1f' : '#26262D', color: recordings.hasConflicts ? '#1A0506' : view === value ? '#0B0B0D' : '#D6D3CC' }}
                >
                  {recordings.activeCount}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        {view === 'guide' ? (
        <>
        <div className="mx-0.5 h-5 w-px bg-line" />
        <FilterChip on={activeGenre === 'all'} onClick={() => setGenreFilter('all')}>All</FilterChip>
        {genres.map((genre) => <FilterChip key={genre} on={activeGenre === genre} onClick={() => setGenreFilter(genre)}>{genre}</FilterChip>)}
        <button
          type="button"
          className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] hover:text-text-1 ${favOnly ? 'ring-1 ring-inset ring-accent/60' : 'hover:!bg-surface-3'}`}
          style={{ background: favOnly ? '#E8BC5A24' : '#141417', color: favOnly ? '#F2F0EB' : '#D6D3CC' }}
          onClick={() => setFavOnly(!favOnly)}
        >
          <span className="text-accent">★</span>Favorites
        </button>
        <div className="ml-auto flex items-center gap-2">
          {sourceOptions.length > 1 ? (
            <div className="relative">
              <select
                className="h-8 cursor-pointer appearance-none rounded-full border border-line bg-surface-1 pl-3 pr-8 text-[13px] text-text-1 outline-none hover:border-[#4A4943] focus:border-[#4A4943]"
                aria-label="Source"
                value={activeSource}
                onChange={(event) => setSourceFilter(event.target.value)}
              >
                <option value="all">All sources</option>
                {sourceOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <span className="pointer-events-none absolute right-3 top-[9px] text-text-3"><ChevronIcon up={false} size={14} /></span>
            </div>
          ) : null}
          <div className="relative w-[220px]">
            <span className="absolute left-3 top-[9px]"><SearchIcon /></span>
            <input
              className="h-8 w-full rounded-full border border-line bg-surface-1 pl-8 pr-3 text-[13px] text-text-1 outline-none placeholder:text-text-3 focus:border-[#4A4943]"
              aria-label="Search channels"
              placeholder="Search channels"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
        </>
        ) : null}
      </div>

      {view === 'recordings' ? (
        <div className="min-h-0 flex-1 overflow-auto border-t border-surface-2 pt-6">
          <RecordingsView
            recordings={recordings}
            channels={channelById}
            now={now}
            tab={recTab}
            onTab={setRecTab}
            onWatch={(id) => {
              tune(id);
              setHeroOpen(true);
            }}
          />
        </div>
      ) : null}

      {/* Guide */}
      <div className={view === 'guide' ? 'relative flex min-h-[240px] flex-1 flex-col' : 'hidden'}>
        {away && channels.length ? (
          <button
            type="button"
            className="absolute bottom-6 right-10 z-[7] flex h-10 items-center gap-2 whitespace-nowrap rounded-[20px] bg-accent px-4 text-[13px] font-semibold text-accent-on shadow-[0_8px_24px_#00000099] hover:bg-accent-hover"
            onClick={() => jumpNow(true)}
          >
            Back to now · {timeLabel(now)}
          </button>
        ) : null}
        <div
          ref={scrollRef}
          className="live-guide-scroll relative min-h-0 flex-1 overflow-auto overscroll-contain border-t border-surface-2"
          onScroll={onGuideScroll}
        >
          <GuideGrid
            channels={channels}
            sources={sourceNames}
            items={items}
            totalSize={rows.getTotalSize()}
            cache={cache}
            now={now}
            selectedId={current.id}
            onTune={tune}
            onInfo={onInfo}
            onFavorite={(channel) => { void favoriteToggle(channel); }}
            visibleBlocks={visibleBlocks}
            markOf={recordings.markOf}
          />
          {!channels.length ? (
            <div className="sticky left-0 w-[min(100vw,720px)] px-10 py-12 text-sm text-text-2">
              No channels match.{' '}
              <button
                type="button"
                className="text-accent hover:text-accent-hover"
                onClick={() => { setGenreFilter('all'); setFavOnly(false); setQuery(''); }}
              >
                Clear filters
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {info ? (
        <ProgramPopover
          info={info}
          now={now}
          nowTitle={infoNow ? programTitle(infoNow) : info.channel.now?.headline ?? null}
          admin={admin}
          onClose={() => setInfo(null)}
          onWatch={() => tune(info.channel.id)}
          onHide={() => { void hide(info.channel); }}
          mark={recordings.markOf(info.channel.id, info.program)}
          canSeries={looksLikeEpisode(info.program)}
          onRecord={() => { void recordings.toggle(info.channel.id, info.program); }}
          onSeries={() => { void recordings.seriesToggle(info.channel.id, info.program); }}
        />
      ) : null}

      {recordings.toast ? (
        <ConflictToast
          text={recordings.toast.text}
          onReview={recordings.toast.conflict ? () => {
            recordings.closeToast();
            setRecTab('scheduled');
            pickView('recordings');
          } : null}
          onClose={recordings.closeToast}
        />
      ) : null}
    </div>
  );
};
