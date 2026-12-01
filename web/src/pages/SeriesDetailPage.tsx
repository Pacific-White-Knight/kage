import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getJson, postJson, putJson } from '../api';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { FindDownloadMenuItems } from '../components/FindDownloadButton';
import { FixMatchModal, MatchToast, rematchPath, rematchToast, UnmatchDialog, useMatchToast } from '../components/FixMatchModal';
import { CastRow } from '../components/CastRow';
import { Menu } from '../components/Menu';
import { PosterCard } from '../components/PosterCard';
import { Row } from '../components/Row';
import { PosterRowSkeleton, TitleDetailSkeleton } from '../components/Skeleton';
import { TitleCredit } from '../components/TitleCredit';
import { TitleHero } from '../components/TitleHero';
import { VideoThumb } from '../components/VideoThumb';
import { filesByQuality, hdrLabel, playVersionFromFile, preferredFileId, progressRatio, qualityFromHeight, qualityMeta, runtimeLabel, timeLeftLabel, titleScoreChips } from '../lib/format';
import { useSearchSources } from '../lib/search-sources';
import { useAuth } from '../store/auth';
import { IEpisode, ISeriesCard } from '../types';

const TAB_LIMIT = 9;

const QualityChip = ({ label }: { label: string }) => (
  <span className="rounded border border-line px-1.5 py-px font-mono text-[10px] font-medium tracking-[0.03em] text-text-2">
    {label}
  </span>
);

const episodePlayTo = (episode: IEpisode, fileId?: string) => {
  const file = (fileId && episode.files.find((row) => row.id === fileId)) || episode.files[0];
  if (!file) return null;
  return episode.playback.positionSeconds > 8 ? `/play/${file.id}?start=${Math.floor(episode.playback.positionSeconds)}` : `/play/${file.id}`;
};


type EpisodeLayout = 'rows' | 'grid';
/** Seasons this long open as a grid unless the show's layout was picked. */
const GRID_FROM_EPISODES = 20;
const layoutKey = (seriesId: string) => `mn-episode-layout:${seriesId}`;
const layoutLoad = (seriesId: string): EpisodeLayout | null => {
  try {
    const value = localStorage.getItem(layoutKey(seriesId));
    return value === 'rows' || value === 'grid' ? value : null;
  } catch { return null; }
};

/** Rows / Grid switch for a season's episodes. */
const EpisodeLayoutToggle = ({ value, onChange }: { value: EpisodeLayout; onChange: (value: EpisodeLayout) => void }) => (
  <div className="flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
    {([
      ['rows', 'Rows', <svg key="r" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><rect x="3" y="4" width="6" height="5" rx="1" /><rect x="3" y="15" width="6" height="5" rx="1" /><path d="M13 6.5h8M13 17.5h8" /></svg>],
      ['grid', 'Grid', <svg key="g" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><rect x="3" y="4" width="7.5" height="7" rx="1" /><rect x="13.5" y="4" width="7.5" height="7" rx="1" /><rect x="3" y="14" width="7.5" height="7" rx="1" /><rect x="13.5" y="14" width="7.5" height="7" rx="1" /></svg>],
    ] as Array<[EpisodeLayout, string, JSX.Element]>).map(([key, label, icon]) => (
      <button
        key={key}
        type="button"
        title={label}
        aria-pressed={value === key}
        className="flex h-7 w-8 items-center justify-center rounded-[5px] hover:text-text-1"
        style={{ background: value === key ? '#26262D' : 'transparent', color: value === key ? '#F2F0EB' : '#85837D' }}
        onClick={() => onChange(key)}
      >
        {icon}
      </button>
    ))}
  </div>
);

export const SeriesDetailPage = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const admin = useAuth((s) => s.user?.role === 'admin');
  // "Find download" lives in the ⋯ menu: load its sites before the menu opens.
  useSearchSources(admin);
  const [series, setSeries] = useState<ISeriesCard | null>(null);
  const [fixOpen, setFixOpen] = useState(false);
  const [unmatchOpen, setUnmatchOpen] = useState(false);
  const [toast, setToast] = useMatchToast();
  /** null while loading: the row holds its place with a skeleton. */
  const [similar, setSimilar] = useState<ISeriesCard[] | null>(null);
  const [seasonIndex, setSeasonIndex] = useState(0);
  /** Rows / grid picked for this show (null: by the season's length). */
  const [layoutPick, setLayoutPick] = useState<{ seriesId: string; value: EpisodeLayout | null }>({ seriesId: '', value: null });
  const [editing, setEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const [fileId, setFileId] = useState('');
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const idRef = useRef(id);
  idRef.current = id;

  const load = useCallback(() => {
    if (!id) return;
    const requested = id;
    void getJson<ISeriesCard>(`/api/series/${requested}`).then((data) => {
      if (idRef.current !== requested) return;
      setSeries(data);
    });
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    setMoreOpen(false);
    setVersionOpen(false);
    setFileId('');
    setEditing(false);
    setFixOpen(false);
    setUnmatchOpen(false);
  }, [id]);
  useEffect(() => {
    if (!id) return;
    const requested = id;
    setSimilar(null);
    void getJson<ISeriesCard[]>(`/api/series/${requested}/similar`).then(
      (rows) => { if (idRef.current === requested) setSimilar(rows); },
      () => { if (idRef.current === requested) setSimilar([]); },
    );
  }, [id]);

  const seasons = useMemo(() => series?.seasons || [], [series]);
  const allEpisodes = useMemo(() => seasons.flatMap((season) => season.episodes.map((episode) => ({ season, episode }))), [seasons]);
  const next = allEpisodes.find(({ episode }) => !episode.playback.watched);
  const inProgress = Boolean(next && next.episode.playback.positionSeconds > 8);

  useEffect(() => {
    if (!seasons.length) return;
    // ?season=N (episode page links) wins; otherwise the season of the next episode to watch.
    const asked = Number(searchParams.get('season'));
    const askedIndex = searchParams.has('season') ? seasons.findIndex((season) => season.seasonNumber === asked) : -1;
    if (askedIndex >= 0) {
      setSeasonIndex(askedIndex);
    } else if (next) {
      const index = seasons.findIndex((season) => season.id === next.season.id);
      if (index >= 0) setSeasonIndex(index);
    }
    // Jump to the current season only when opening a title.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series?.id]);

  useEffect(() => {
    const files = next?.episode.files?.length
      ? next.episode.files
      : (seasons[0]?.episodes[0]?.files || []);
    setFileId((current) => {
      const ids = files.map((file) => file.id);
      if (current && ids.includes(current)) return current;
      return preferredFileId(files);
    });
  }, [next?.episode.id, seasons]);

  if (!series) return <TitleDetailSkeleton kind="tv" />;
  const switching = Boolean(id && series.id !== id);

  const season = seasons[seasonIndex] || seasons[0];
  const useTabs = seasons.length <= TAB_LIMIT;
  const playFiles = next?.episode.files?.length ? next.episode.files : (season?.episodes[0]?.files || []);
  const versions = filesByQuality(playFiles).map(playVersionFromFile);
  const selectedFile = playFiles.find((row) => row.id === fileId) || filesByQuality(playFiles)[0];
  const nextFile = selectedFile;
  const playLabel = next
    ? `${inProgress ? 'Resume' : 'Play'} S${next.season.seasonNumber} · E${next.episode.episodeNumber}`
    : 'Play';
  const playTo = nextFile
    ? (next && inProgress ? `/play/${nextFile.id}?start=${Math.floor(next.episode.playback.positionSeconds)}` : `/play/${nextFile.id}`)
    : null;
  const yearLabel = series.endYear && series.status === 'Ended'
    ? `${series.year}–${series.endYear}`
    : series.year ? `${series.year}–` : '';
  const meta = [
    yearLabel,
    series.seasonCount ? `${series.seasonCount} season${series.seasonCount === 1 ? '' : 's'}` : '',
    series.episodeCount ? `${series.episodeCount} episode${series.episodeCount === 1 ? '' : 's'}` : '',
    qualityMeta(series.quality, null),
  ].filter(Boolean);
  const titleWatched = !next;
  const leftHere = season ? season.episodes.filter((episode) => !episode.playback.watched).length : 0;
  const allWatched = Boolean(season && season.episodes.length && leftHere === 0);
  // Long seasons open as a grid, short ones as rows, unless a layout was picked for this show.
  const layoutPicked = layoutPick.seriesId === series.id ? layoutPick.value : layoutLoad(series.id);
  const layout: EpisodeLayout = layoutPicked ?? ((season?.episodes.length || 0) >= GRID_FROM_EPISODES ? 'grid' : 'rows');
  const layoutSet = (value: EpisodeLayout) => {
    setLayoutPick({ seriesId: series.id, value });
    try { localStorage.setItem(layoutKey(series.id), value); } catch { /* private mode: this visit only */ }
  };
  const seasonName = season ? season.title || `Season ${season.seasonNumber}` : '';

  // Every episode's intro or credits decided again now (after a detection fix, or a bad result).
  const detectAgain = (kind: 'intro' | 'credits') => {
    setMoreOpen(false);
    if (!series) return;
    void postJson(`/api/series/${series.id}/detect`, { kind }).then(
      () => setToast(`Detecting ${kind === 'intro' ? 'intros' : 'credits'} for ${series.title} · progress in Settings → Tasks`),
      (err) => setToast(err instanceof Error && /already running/i.test(err.message)
        ? 'Another library job is running: try again when it finishes'
        : 'Could not start detection'),
    );
  };

  const markEpisodes = (episodes: IEpisode[], watched: boolean) => {
    void Promise.all(episodes.map((episode) => putJson('/api/watched', { itemKind: 'episode', itemId: episode.id, watched }))).then(load);
  };

  return (
    <div aria-busy={switching || undefined} aria-label={switching ? 'Loading' : undefined}>
      <TitleHero
        kind="tv"
        title={series.title}
        posterUrl={series.posterUrl}
        credit={(
          <TitleCredit
            directors={series.directors}
            directorLinks={series.directorLinks}
            composers={series.composers}
          />
        )}
        meta={meta}
        rating={series.rating}
        scores={series.scores?.length ? series.scores : titleScoreChips(series.score)}
        ratingKey={`series:${series.id}`}
        genres={series.genres}
        playLabel={playLabel}
        playTo={playTo}
        versions={versions}
        selectedVersionId={nextFile?.id}
        onSelectVersion={setFileId}
        versionOpen={versionOpen}
        onVersionOpenChange={(open) => { setVersionOpen(open); if (open) setMoreOpen(false); }}
        trailerKey={series.trailerKey}
        watched={titleWatched}
        onToggleWatched={() => markEpisodes(allEpisodes.map((row) => row.episode), !titleWatched)}
        progress={inProgress && next ? { position: next.episode.playback.positionSeconds, duration: next.episode.playback.durationSeconds } : null}
        timeLeft={inProgress && next
          ? `S${next.season.seasonNumber} · E${next.episode.episodeNumber} · ${next.episode.title}`
          : ''}
        synopsis={series.overview}
        cast={series.cast}
        more={admin || season || versions.length > 1 ? (
          <Menu open={moreOpen} onClose={closeMore}>
            <button
              type="button"
              title="More"
              className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-white/[0.12] text-lg hover:bg-white/[0.18]"
              style={{ background: moreOpen ? '#ffffff2e' : undefined }}
              onClick={() => { setMoreOpen((open) => !open); setVersionOpen(false); }}
            >
              ⋯
            </button>
            {moreOpen ? (
              <div className="absolute left-0 top-14 z-10 w-[240px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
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
                <FindDownloadMenuItems kind="tv" title={series.title} year={series.year} onPick={closeMore} />
                {season ? (
                  <>
                    <div className="px-3 pb-1 pt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-text-3">{seasonName}</div>
                    <button
                      type="button"
                      className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3"
                      onClick={() => { setMoreOpen(false); markEpisodes(season.episodes, !allWatched); }}
                    >
                      {allWatched ? 'Mark season unwatched' : 'Mark season watched'}
                    </button>
                  </>
                ) : null}
                {admin ? (
                  <>
                    {season ? <div className="mx-1 my-1.5 h-px bg-line" /> : null}
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setEditing(true); }}>Edit metadata</button>
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { setMoreOpen(false); setFixOpen(true); }}>Fix match…</button>
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => detectAgain('intro')}>Detect intros again</button>
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => detectAgain('credits')}>Detect credits again</button>
                    <div className="mx-1 my-1.5 h-px bg-line" />
                    <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm text-danger hover:bg-surface-3" onClick={() => { setMoreOpen(false); setUnmatchOpen(true); }}>Unmatch</button>
                  </>
                ) : null}
              </div>
            ) : null}
          </Menu>
        ) : undefined}
      />

      <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
        {season ? (
          <section>
            {useTabs ? (
              <div className="mb-5 flex flex-wrap items-center gap-4 border-b border-line">
                <div className="flex gap-1 overflow-x-auto">
                  {seasons.map((row, index) => {
                    const left = row.episodes.filter((episode) => !episode.playback.watched).length;
                    const on = index === seasonIndex;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        className="flex items-center gap-2 whitespace-nowrap px-4 py-3 text-[15px] font-medium hover:text-text-1"
                        style={{ color: on ? '#F2F0EB' : '#A8A6A0', boxShadow: `inset 0 -2px 0 ${on ? '#E8BC5A' : 'transparent'}` }}
                        onClick={() => setSeasonIndex(index)}
                      >
                        {row.title || `Season ${row.seasonNumber}`}
                        <span className="font-mono text-[11px] text-text-3">{left ? `${left} new` : '✓'}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="ml-auto flex items-center pb-2">
                  <EpisodeLayoutToggle value={layout} onChange={layoutSet} />
                </div>
              </div>
            ) : (
              <div className="mb-5 flex flex-col gap-5 border-b border-line pb-5">
                <div className="flex flex-wrap gap-1.5">
                  {seasons.map((row, index) => {
                    const left = row.episodes.filter((episode) => !episode.playback.watched).length;
                    const on = index === seasonIndex;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        title={`Season ${row.seasonNumber}${left ? ` · ${left} unwatched` : ' · watched'}`}
                        className="relative flex h-10 w-11 items-center justify-center rounded-md border font-mono text-sm hover:border-[#85837D]"
                        style={{
                          background: on ? '#E8BC5A' : (left ? '#1C1C21' : 'transparent'),
                          color: on ? '#1A1200' : (left ? '#F2F0EB' : '#85837D'),
                          borderColor: on ? '#E8BC5A' : (left ? '#2E2E36' : '#1C1C21'),
                        }}
                        onClick={() => setSeasonIndex(index)}
                      >
                        {row.seasonNumber}
                        {left > 0 && left < row.episodes.length ? (
                          <span className="absolute right-[5px] top-[5px] h-1.5 w-1.5 rounded-full" style={{ background: on ? '#1A1200' : '#E8BC5A' }} />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-baseline gap-4">
                  <h3 className="m-0 font-display text-2xl font-medium">{season.title || `Season ${season.seasonNumber}`}</h3>
                  <span className="font-mono text-xs text-text-3">
                    {season.episodes.length} episodes{leftHere ? ` · ${leftHere} unwatched` : ' · watched'}
                  </span>
                  <div className="ml-auto self-center">
                    <EpisodeLayoutToggle value={layout} onChange={layoutSet} />
                  </div>
                </div>
              </div>
            )}

            {layout === 'grid' ? (
              <div className="grid gap-x-4 gap-y-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
                {season.episodes.map((episode) => {
                  const isNext = next?.episode.id === episode.id;
                  const file = (isNext && fileId && episode.files.find((row) => row.id === fileId))
                    || filesByQuality(episode.files)[0]
                    || episode.files[0];
                  const hasProgress = isNext && inProgress;
                  const ratio = progressRatio(episode.playback.positionSeconds, episode.playback.durationSeconds);
                  const minutes = file?.duration ? Math.max(1, Math.round(file.duration / 60)) : series.runtime;
                  const watched = episode.playback.watched;
                  return (
                    <Link key={episode.id} to={`/episodes/${episode.id}`} className="flex min-w-0 flex-col gap-2.5 text-text-1 hover:text-text-1">
                      <VideoThumb
                        title={episode.title}
                        imageUrl={episode.stillUrl}
                        imageWidth={320}
                        playTo={episodePlayTo(episode, isNext ? fileId : undefined)}
                        progress={hasProgress ? ratio : 0}
                        className={isNext ? 'outline outline-1 -outline-offset-1 outline-accent/40' : ''}
                      >
                        <span className="absolute left-2.5 top-2 rounded bg-[#0B0B0Daa] px-1.5 py-0.5 font-mono text-xs font-medium text-text-1">{episode.episodeNumber}</span>
                        {isNext ? (
                          <span className="absolute bottom-3 left-2.5 rounded bg-accent px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-on">UP NEXT</span>
                        ) : null}
                        <button
                          type="button"
                          title={watched ? 'Mark unwatched' : 'Mark watched'}
                          className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full border text-xs hover:border-[#85837D]"
                          style={{
                            background: watched ? '#0B0B0Dcc' : '#0B0B0D99',
                            borderColor: watched ? '#3DD68C66' : '#2E2E36',
                            color: watched ? '#3DD68C' : '#85837D',
                          }}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            void putJson('/api/watched', { itemKind: 'episode', itemId: episode.id, watched: !watched }).then(load);
                          }}
                        >
                          ✓
                        </button>
                      </VideoThumb>
                      <div className="flex min-w-0 flex-col gap-1">
                        <span title={episode.title} className="truncate text-sm font-semibold">{episode.title}</span>
                        <span className="truncate font-mono text-[11px] text-text-3">
                          {[`S${season.seasonNumber} · E${episode.episodeNumber}`, minutes ? runtimeLabel(minutes) : '', hasProgress ? timeLeftLabel(episode.playback.positionSeconds, episode.playback.durationSeconds) : ''].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : null}
            {layout !== 'grid' ? (
            <div className="flex flex-col gap-1">
              {season.episodes.map((episode) => {
                const isNext = next?.episode.id === episode.id;
                const file = (isNext && fileId && episode.files.find((row) => row.id === fileId))
                  || filesByQuality(episode.files)[0]
                  || episode.files[0];
                const hasProgress = isNext && inProgress;
                const ratio = progressRatio(episode.playback.positionSeconds, episode.playback.durationSeconds);
                const minutes = file?.duration ? Math.max(1, Math.round(file.duration / 60)) : series.runtime;
                const quality = qualityFromHeight(file?.height);
                const hdr = hdrLabel(file?.hdrKind);
                const chips = [...(quality ? [quality] : []), ...(hdr ? [hdr] : [])];
                // The row opens the episode page; the thumbnail's ▶ plays it straight away.
                const playTo = episodePlayTo(episode, isNext ? fileId : undefined);
                return (
                  <Link
                    key={episode.id}
                    to={`/episodes/${episode.id}`}
                    className="grid items-center gap-5 rounded-[10px] p-3 text-text-1 hover:bg-surface-1 hover:text-text-1"
                    style={{
                      gridTemplateColumns: '40px 224px minmax(0,1fr) 56px',
                      background: isNext ? '#141417' : 'transparent',
                    }}
                  >
                    <div className="text-center font-mono text-sm" style={{ color: isNext ? '#E8BC5A' : '#85837D' }}>{episode.episodeNumber}</div>
                    <VideoThumb
                      title={episode.title}
                      imageUrl={episode.stillUrl}
                      imageWidth={224}
                      playTo={playTo}
                      progress={hasProgress ? ratio : 0}
                    />
                    <div className="min-w-0">
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold">{episode.title}</span>
                        {isNext ? (
                          <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-on">UP NEXT</span>
                        ) : null}
                        {chips.map((label, index) => (
                          <QualityChip key={`${label}:${index}`} label={label} />
                        ))}
                      </div>
                      <div className="mb-2 font-mono text-xs text-text-3">
                        {[`S${season.seasonNumber}`, `E${episode.episodeNumber}`, minutes ? runtimeLabel(minutes) : '', hasProgress ? timeLeftLabel(episode.playback.positionSeconds, episode.playback.durationSeconds) : ''].filter(Boolean).join(' · ')}
                      </div>
                      {episode.overview ? <div className="max-w-[720px] text-pretty text-sm leading-normal text-text-2">{episode.overview}</div> : null}
                    </div>
                    <button
                      type="button"
                      title={episode.playback.watched ? 'Mark unwatched' : 'Mark watched'}
                      className="flex h-10 w-10 justify-self-end items-center justify-center rounded-full border text-sm hover:border-[#85837D]"
                      style={{
                        background: episode.playback.watched ? '#3DD68C1f' : 'transparent',
                        borderColor: episode.playback.watched ? '#3DD68C66' : '#2E2E36',
                        color: episode.playback.watched ? '#3DD68C' : '#4A4943',
                      }}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void putJson('/api/watched', { itemKind: 'episode', itemId: episode.id, watched: !episode.playback.watched }).then(load);
                      }}
                    >
                      ✓
                    </button>
                  </Link>
                );
              })}
            </div>
            ) : null}
          </section>
        ) : null}

        <CastRow cast={series.cast} />

        {similar === null ? (
          <PosterRowSkeleton title="More like this" />
        ) : similar.length ? (
          <Row title="More like this">
            {similar.map((row) => (
              <PosterCard
                key={row.id}
                to={`/tv/${row.id}`}
                title={row.title}
                subtitle={row.year ? String(row.year) : ''}
                imageUrl={row.posterUrl}
              />
            ))}
          </Row>
        ) : null}
      </main>

      {editing ? (
        <EditMetadataModal
          kind="series"
          id={series.id}
          title={series.title}
          year={series.year}
          overview={series.overview}
          rating={series.rating}
          posterUrl={series.posterUrl}
          backdropUrl={series.backdropUrl}
          onClose={() => setEditing(false)}
          onDone={load}
        />
      ) : null}
      {fixOpen ? (
        <FixMatchModal
          kind="tv"
          id={series.id}
          title={series.title}
          year={series.year}
          tmdbId={series.tmdbId}
          filePath={(() => {
            const first = allEpisodes.flatMap(({ episode }) => episode.files || [])[0];
            return first ? `${first.folder}\\${first.basename}` : '';
          })()}
          onClose={() => setFixOpen(false)}
          onDone={(result) => {
            setFixOpen(false);
            if (result.kind === 'series' && result.id === series.id) {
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
          kind="tv"
          id={series.id}
          title={series.title}
          fileCount={allEpisodes.reduce((n, { episode }) => n + (episode.files?.length || 0), 0)}
          onClose={() => setUnmatchOpen(false)}
          onDone={() => navigate('/settings#unmatched')}
        />
      ) : null}
      <MatchToast text={toast} />
    </div>
  );
};
