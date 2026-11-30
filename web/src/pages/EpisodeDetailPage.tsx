import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getJson, putJson } from '../api';
import { Carousel } from '../components/Carousel';
import { CastPortrait } from '../components/CastRow';
import { PlayVersionButton } from '../components/PlayVersionButton';
import { Bone } from '../components/Skeleton';
import { StarRating } from '../components/StarRating';
import { VideoThumb } from '../components/VideoThumb';
import { artSized } from '../lib/art';
import {
  audioLabel, filesByQuality, hdrLabel, heroBackdrop, playVersionFromFile, posterTone, progressRatio, qualityFromHeight,
  runtimeLabel, scoreTone, timeLeftLabel, titleScoreChips,
} from '../lib/format';
import { useMyRating } from '../lib/useMyRating';
import { IEpisodeDetail, IEpisodeStripItem } from '../types';

const HERO_FADE = 'linear-gradient(90deg,#0B0B0D 0%,#0B0B0Dd9 38%,#0B0B0D33 75%),linear-gradient(0deg,#0B0B0D 0%,#0B0B0D00 45%)';
const RESUME_MIN_SECONDS = 8;

/** 'YYYY-MM-DD' → "Feb 7, 2025" (UTC, so the day doesn't shift with the time zone). */
const airLabel = (value: string | null) => {
  if (!value) return '';
  const [y, m, d] = value.split('-').map(Number);
  if (!y) return '';
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

const actionBtn = 'inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-white/[0.12] text-[15px] font-medium text-text-1 hover:bg-white/[0.18] hover:text-text-1';

/**
 * One episode in the "More from Season N" strip: same card treatment as Continue watching (the
 * card opens the episode page, the ▶ plays it).
 */
const StripCard = ({ row, current }: { row: IEpisodeStripItem; current: boolean }) => {
  const { watched, positionSeconds, durationSeconds } = row.playback;
  const resume = !watched && positionSeconds > RESUME_MIN_SECONDS;
  const playTo = row.fileId ? `/play/${row.fileId}${resume ? `?start=${Math.floor(positionSeconds)}` : ''}` : null;
  return (
    <Link
      to={`/episodes/${row.id}`}
      className="flex w-[280px] shrink-0 flex-col gap-2.5 text-text-1 transition-opacity duration-150 hover:text-text-1 hover:opacity-[0.92]"
    >
      <VideoThumb
        title={row.title}
        imageUrl={row.stillUrl}
        imageWidth={280}
        playTo={playTo}
        progress={watched ? 0 : progressRatio(positionSeconds, durationSeconds)}
        className={current ? 'outline outline-2 -outline-offset-2 outline-accent' : ''}
      >
        {current ? (
          <span className="absolute left-2 top-2 flex h-[22px] items-center rounded-full bg-accent px-2 text-[11px] font-semibold text-accent-on">Viewing</span>
        ) : null}
        {watched ? (
          <span title="Watched" className="absolute right-2 top-2 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#0B0B0Dcc] text-xs text-success">✓</span>
        ) : null}
      </VideoThumb>
      <div className="min-w-0">
        <div className="font-mono text-[11px] text-text-3">{[`E${row.episodeNumber}`, runtimeLabel(row.runtime)].filter(Boolean).join(' · ')}</div>
        <div className={`mt-[3px] truncate text-sm font-medium ${current ? 'text-accent' : ''}`}>{row.title}</div>
      </div>
    </Link>
  );
};

const EpisodeSkeleton = () => (
  <section className="relative overflow-hidden px-10">
    <div className="absolute inset-0" style={{ background: HERO_FADE }} />
    <div className="relative flex flex-col gap-7 pb-12 pt-7">
      <Bone className="h-3.5 w-56" />
      <div className="flex flex-wrap items-start gap-12">
        <Bone className="aspect-video min-w-[300px] flex-[0_1_420px] rounded-[10px]" />
        <div className="flex min-w-0 max-w-[760px] flex-[1_1_480px] flex-col gap-4">
          <Bone className="h-3 w-16" />
          <Bone className="h-12 w-[28rem] max-w-full" />
          <Bone className="h-3 w-72 max-w-full" />
          <Bone className="mt-6 h-12 w-64" />
          <Bone className="h-16 w-full max-w-[680px]" />
        </div>
      </div>
    </div>
  </section>
);

/** Episode page (/episodes/:id): play it, its details and guest stars, the rest of its season. */
export const EpisodeDetailPage = () => {
  const { id } = useParams();
  const [episode, setEpisode] = useState<IEpisodeDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [fileId, setFileId] = useState('');
  const [versionOpen, setVersionOpen] = useState(false);
  const [mine, setMine] = useMyRating(id ? `episode:${id}` : undefined);
  const idRef = useRef(id);
  idRef.current = id;

  const load = useCallback(() => {
    if (!id) return;
    const requested = id;
    getJson<IEpisodeDetail>(`/api/episodes/${encodeURIComponent(requested)}`)
      .then((data) => {
        if (idRef.current !== requested) return;
        setEpisode(data);
        setFailed(false);
      })
      .catch(() => { if (idRef.current === requested) setFailed(true); });
  }, [id]);

  useEffect(() => {
    setFileId('');
    setVersionOpen(false);
    load();
  }, [load]);

  if (failed) {
    return <main className="px-10 pb-24 pt-14 text-sm text-text-2">Couldn't load this episode.</main>;
  }
  if (!episode || episode.id !== id) return <EpisodeSkeleton />;

  const files = filesByQuality(episode.files);
  const file = files.find((row) => row.id === fileId) || files[0];
  const versions = files.map(playVersionFromFile);
  const { positionSeconds, durationSeconds, watched } = episode.playback;
  const inProgress = !watched && positionSeconds > RESUME_MIN_SECONDS;
  const ratio = progressRatio(positionSeconds, durationSeconds);
  const playTo = file ? (inProgress ? `/play/${file.id}?start=${Math.floor(positionSeconds)}` : `/play/${file.id}`) : null;
  const seasonName = episode.seasonTitle || `Season ${episode.seasonNumber}`;
  const seasonTo = `/tv/${episode.seriesId}?season=${episode.seasonNumber}`;
  const chips = [episode.rating, qualityFromHeight(file?.height), hdrLabel(file?.hdrKind), file ? audioLabel(file.audioCodecs) : '']
    .filter((chip): chip is string => Boolean(chip));
  const scores = titleScoreChips(episode.score);
  const toggleWatched = () => {
    void putJson('/api/watched', { itemKind: 'episode', itemId: episode.id, watched: !watched }).then(load);
  };

  const still = (
    <div
      className={`relative aspect-video overflow-hidden rounded-[10px] shadow-poster outline outline-1 -outline-offset-1 outline-white/10 transition-[box-shadow] duration-150 ${playTo ? 'group-hover:shadow-[0_0_0_2px_#E8BC5A,0_24px_60px_#00000080]' : ''}`}
      style={{ background: episode.stillUrl ? '#141417' : posterTone(episode.title) }}
    >
      {episode.stillUrl ? <img src={artSized(episode.stillUrl, 420)} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : null}
      {playTo ? (
        // ▶ on hover / keyboard focus only (always shown on touch screens, which can't hover).
        <div className="absolute inset-0 flex items-center justify-center transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-visible:opacity-100">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#0B0B0Daa] text-base text-text-1 transition-colors duration-150 group-hover:bg-accent group-hover:text-accent-on">▶</div>
        </div>
      ) : null}
    </div>
  );

  return (
    <div>
      <section className="relative overflow-hidden">
        {/* Same colour wash and fade as the show page's hero. */}
        <div className="absolute inset-0" style={{ background: heroBackdrop(episode.seriesTitle, 'tv') }} />
        <div className="absolute inset-0" style={{ background: HERO_FADE }} />
        <div className="relative flex flex-col gap-7 px-10 pb-12 pt-7">
          <nav className="flex flex-wrap items-center gap-2 text-[13px] text-text-2" aria-label="Breadcrumb">
            <Link to={`/tv/${episode.seriesId}`} className="text-text-2 hover:text-text-1">{episode.seriesTitle}</Link>
            <span className="text-[#4A4943]">›</span>
            <Link to={seasonTo} className="text-text-2 hover:text-text-1">{seasonName}</Link>
            <span className="text-[#4A4943]">›</span>
            <span className="text-text-1">Episode {episode.episodeNumber}</span>
          </nav>

          <div className="flex flex-wrap items-start gap-12">
            <div className="flex min-w-[300px] flex-[0_1_420px] flex-col gap-3.5">
              {playTo ? <Link to={playTo} className="group block" title={inProgress ? 'Resume' : 'Play'}>{still}</Link> : still}
              {inProgress ? (
                <div className="flex flex-col gap-2">
                  <div className="h-1 rounded-sm bg-white/15">
                    <div className="h-full rounded-sm bg-accent" style={{ width: `${Math.round(ratio * 100)}%` }} />
                  </div>
                  <span className="font-mono text-xs text-text-2">{timeLeftLabel(positionSeconds, durationSeconds)}</span>
                </div>
              ) : null}
              {watched ? (
                <div className="flex items-center gap-2 text-sm text-success">✓ <span className="text-text-1">Watched</span></div>
              ) : null}
            </div>

            <div className="min-w-0 max-w-[760px] flex-[1_1_480px]">
              <div className="mb-3 font-mono text-xs font-medium uppercase tracking-[0.08em] text-accent">
                S{episode.seasonNumber} · E{episode.episodeNumber}
              </div>
              <h1 className="mb-4 text-balance font-display text-[48px] font-bold leading-[1.02] tracking-[-0.03em]">{episode.title}</h1>
              <div className="mb-4 flex flex-wrap items-center gap-x-3.5 gap-y-2 font-mono text-xs text-text-2">
                {airLabel(episode.airDate) ? <span>{airLabel(episode.airDate)}</span> : null}
                {episode.runtime ? <span>{runtimeLabel(episode.runtime)}</span> : null}
                {chips.map((chip, index) => (
                  <span key={`${chip}:${index}`} className="whitespace-nowrap rounded border border-[#4A4943] px-1.5 py-px text-text-1">{chip}</span>
                ))}
              </div>
              <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2.5">
                {scores.map((chip) => {
                  const tone = scoreTone(chip.src);
                  return (
                    <div key={chip.src} title={chip.tip} className="flex items-center gap-2 whitespace-nowrap">
                      <span className="rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-[0.04em]" style={{ background: tone.bg, color: tone.fg }}>
                        {chip.src}
                      </span>
                      <span className="text-[15px] font-semibold">{chip.value}</span>
                    </div>
                  );
                })}
                {scores.length ? <div className="h-5 w-px bg-line" /> : null}
                <div className="flex items-center gap-2">
                  <span className="whitespace-nowrap text-[13px] text-text-2">{mine ? 'Your rating' : 'Rate'}</span>
                  <StarRating value={mine} onChange={setMine} />
                </div>
              </div>

              <div className="mb-6 flex flex-wrap items-center gap-3">
                {playTo ? (
                  <PlayVersionButton
                    label={inProgress ? 'Resume' : 'Play'}
                    to={playTo}
                    versions={versions}
                    selectedId={file?.id}
                    onSelect={setFileId}
                    open={versionOpen}
                    onOpenChange={setVersionOpen}
                  />
                ) : null}
                {inProgress && file ? <Link to={`/play/${file.id}`} className={`${actionBtn} px-5`}>Play from start</Link> : null}
                <button
                  type="button"
                  title={watched ? 'Mark unwatched' : 'Mark watched'}
                  className={`${actionBtn} w-12 justify-center text-base`}
                  style={{ color: watched ? '#3DD68C' : '#F2F0EB' }}
                  onClick={toggleWatched}
                >
                  ✓
                </button>
              </div>

              {episode.overview ? (
                <p className="mb-5 mt-0 max-w-[680px] text-pretty text-base leading-[1.6] text-[#D6D3CC]">{episode.overview}</p>
              ) : null}
              {episode.directors.length || episode.writers.length ? (
                <div className="flex flex-wrap gap-x-7 gap-y-2 text-sm">
                  {episode.directors.length ? <div><span className="text-text-3">Directed by </span>{episode.directors.join(', ')}</div> : null}
                  {episode.writers.length ? <div><span className="text-text-3">Written by </span>{episode.writers.join(', ')}</div> : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <main className="flex flex-col gap-12 px-10 pb-24">
        {episode.guestStars.length ? (
          <section>
            <div className="mb-4 flex items-baseline gap-2.5">
              <h2 className="m-0 font-display text-[22px] font-medium">Guest stars</h2>
              <span className="font-mono text-xs text-text-3">{episode.guestStars.length}</span>
              <Link to={`/tv/${episode.seriesId}`} className="ml-auto text-[13px] font-medium text-text-2 hover:text-text-1">Series cast ›</Link>
            </div>
            <div className="grid gap-x-3.5 gap-y-[18px]" style={{ gridTemplateColumns: 'repeat(auto-fill, 108px)' }}>
              {episode.guestStars.map((member, index) => (
                <CastPortrait key={`${member.id ?? member.name}:${member.role}:${index}`} member={member} roleShown />
              ))}
            </div>
          </section>
        ) : null}

        {episode.seasonEpisodes.length > 1 ? (
          <Carousel
            title={`More from ${seasonName}`}
            actions={<Link to={seasonTo} className="text-[13px] font-medium text-text-2 hover:text-text-1">All episodes ›</Link>}
          >
            {episode.seasonEpisodes.map((row) => <StripCard key={row.id} row={row} current={row.id === episode.id} />)}
          </Carousel>
        ) : null}
      </main>
    </div>
  );
};
