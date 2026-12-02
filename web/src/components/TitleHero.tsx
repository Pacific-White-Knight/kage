import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { heroBackdrop, progressRatio, scoreTone, titleSizeFor } from '../lib/format';
import { ICastMember, ILibraryStore, IPlayVersion } from '../types';
import { CastSide } from './CastRow';
import { Hint } from './Hint';
import { PlayVersionButton } from './PlayVersionButton';
import { StarRating } from './StarRating';
import { TrailerOverlay } from './TrailerOverlay';
import { artSized } from '../lib/art';
import { useMyRating } from '../lib/useMyRating';

const SYN_CLAMP = 260;

/** A film frame (sprocket edges) with a play triangle: the Trailer button. */
const TrailerIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" />
    <path d="M10.5 9.6v4.8l3.8-2.4z" fill="currentColor" strokeWidth="1.2" />
  </svg>
);

export const TitleHero = ({
  kind = 'movie',
  kindLabel,
  title,
  posterUrl,
  credit,
  meta,
  metaExtra,
  rating,
  scores,
  ratingKey,
  genres,
  playLabel,
  playTo,
  versions,
  selectedVersionId,
  onSelectVersion,
  versionOpen,
  onVersionOpenChange,
  restartTo,
  trailerKey,
  watched,
  onToggleWatched,
  watchedTitle,
  progress,
  timeLeft,
  synopsis,
  find,
  more,
  cast,
  stores,
}: {
  kind?: 'movie' | 'tv';
  kindLabel?: string;
  title: string;
  posterUrl?: string | null;
  /** Under the title: "Directed by …" (may hold links, see MovieCredit). */
  credit?: ReactNode;
  meta: string[];
  /** After the rating badge in the meta row (e.g. the movie's "♪ Soundtrack" chip). */
  metaExtra?: ReactNode;
  rating?: string | null;
  scores?: Array<{ src: string; value: string; tip: string }>;
  ratingKey?: string;
  genres?: string[];
  playLabel: string;
  playTo?: string | null;
  versions?: IPlayVersion[];
  selectedVersionId?: string;
  onSelectVersion?: (id: string) => void;
  versionOpen?: boolean;
  onVersionOpenChange?: (open: boolean) => void;
  restartTo?: string | null;
  /** YouTube id of the trailer; it plays in an overlay. */
  trailerKey?: string | null;
  watched?: boolean;
  onToggleWatched?: () => void;
  watchedTitle?: string;
  progress?: { position: number; duration: number } | null;
  timeLeft?: string;
  synopsis?: string | null;
  /** After Trailer: the "Find download" button (admins). */
  find?: ReactNode;
  more?: ReactNode;
  cast?: ICastMember[] | null;
  /** Signed-in stores this title was imported from. Watch opens the store's player. */
  stores?: ILibraryStore[] | null;
}) => {
  const ratio = progress ? progressRatio(progress.position, progress.duration) : 0;
  const showProgress = Boolean(progress && ratio > 0 && ratio < 1);
  const syn = synopsis || '';
  const synLong = syn.length > SYN_CLAMP;
  const [synOpen, setSynOpen] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [mine, setStars] = useMyRating(ratingKey);
  const chips = scores || [];

  useEffect(() => { setSynOpen(false); setTrailerOpen(false); }, [title]);
  const trailerClose = useCallback(() => setTrailerOpen(false), []);
  const watchedLabel = watchedTitle || (watched ? 'Mark unwatched' : 'Mark watched');

  return (
    // Only the backdrop is clipped: the ⋯ menu (admin items, versions) can run past the hero.
    <section className="title-hero relative">
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute inset-0" style={{ background: heroBackdrop(title, kind) }} />
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(90deg,#0B0B0D 0%,#0B0B0Dd9 38%,#0B0B0D33 75%),linear-gradient(0deg,#0B0B0D 0%,#0B0B0D00 45%)' }}
        />
      </div>
      <div className="relative flex flex-wrap items-start gap-12 px-10 pb-12 pt-14">
        <div className="flex w-[300px] shrink-0 flex-col gap-3.5" style={{ flex: '0 0 300px' }}>
          <div className={`relative overflow-hidden rounded-[10px] shadow-[0_24px_60px_#00000080] ${posterUrl ? '' : 'art-edge'}`} style={{ aspectRatio: '2 / 3' }}>
            {posterUrl ? (
              <img src={artSized(posterUrl, 320)} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-end p-4" style={{ background: heroBackdrop(title, kind) }}>
                <span className="font-display text-[22px] font-bold leading-none text-white/80">{title}</span>
              </div>
            )}
          </div>
          <div className="flex min-h-1 flex-col gap-2">
            <div className="h-1">
              {showProgress ? (
                <div className="h-full rounded-sm bg-white/15">
                  <div className="h-full rounded-sm bg-accent" style={{ width: `${Math.round(ratio * 100)}%` }} />
                </div>
              ) : null}
            </div>
            {showProgress && timeLeft ? (
              <span className="text-pretty font-mono text-xs leading-normal text-text-2">{timeLeft}</span>
            ) : null}
          </div>
        </div>
        <div className="min-w-0 max-w-[760px] flex-1 basis-[480px]">
          {kindLabel ? (
            <div className="mb-3 font-mono text-xs uppercase tracking-[0.08em] text-accent">{kindLabel}</div>
          ) : null}
          <h1
            className="font-display font-bold tracking-[-0.03em] text-balance"
            style={{ fontSize: titleSizeFor(title), lineHeight: 1, margin: '0 0 16px' }}
          >
            {title}
          </h1>
          <div className="-mt-1.5 mb-4 min-h-[23px] text-[15px] text-text-2">{credit || '\u00a0'}</div>
          <div className="mb-4 flex flex-wrap items-center gap-x-3.5 gap-y-2 font-mono text-xs text-text-2">
            {meta.filter(Boolean).map((item, index) => <span key={`${item}:${index}`}>{item}</span>)}
            {rating ? (
              <span className="whitespace-nowrap rounded border border-[#4A4943] px-1.5 py-px text-text-1">{rating}</span>
            ) : null}
            {metaExtra}
          </div>
          {chips.length || ratingKey ? (
            <div className="mb-[18px] flex flex-wrap items-center gap-x-5 gap-y-2.5">
              {chips.map((chip) => {
                const tone = scoreTone(chip.src);
                return (
                  <div key={chip.src} title={chip.tip} className="flex items-center gap-2 whitespace-nowrap">
                    <span
                      className="rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-[0.04em]"
                      style={{ background: tone.bg, color: tone.fg }}
                    >
                      {chip.src}
                    </span>
                    <span className="text-[15px] font-semibold">{chip.value}</span>
                  </div>
                );
              })}
              {chips.length && ratingKey ? <div className="h-5 w-px bg-line" /> : null}
              {ratingKey ? <StarRating value={mine} onChange={setStars} /> : null}
            </div>
          ) : null}
          {genres?.length ? (
            <div className="mb-6 flex flex-wrap gap-2">
              {genres.map((genre, index) => (
                <span key={`${genre}:${index}`} className="flex h-7 items-center rounded bg-white/[0.08] px-2.5 text-[13px]">{genre}</span>
              ))}
            </div>
          ) : null}
          {/* No actions (e.g. a person page): skip the row and its margin. */}
          {playTo || stores?.length || restartTo || trailerKey || find || onToggleWatched || more ? (
          <div className="mb-6 flex flex-wrap items-center gap-3">
            {playTo ? (
              <PlayVersionButton
                label={playLabel}
                to={playTo}
                versions={versions || []}
                selectedId={selectedVersionId}
                onSelect={onSelectVersion}
                open={Boolean(versionOpen)}
                onOpenChange={onVersionOpenChange || (() => undefined)}
              />
            ) : null}
            {(stores || []).slice(0, 4).map((store, index) => {
              const primary = !playTo && index === 0;
              return (
                <a
                  key={store.id}
                  href={store.watchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={primary
                    ? 'inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-accent px-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover hover:text-accent-on'
                    : 'inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium text-text-1 hover:bg-white/[0.18] hover:text-text-1'}
                >
                  Watch on {store.name}
                </a>
              );
            })}
            {restartTo ? (
              <Link
                to={restartTo}
                className="inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium text-text-1 hover:bg-white/[0.18] hover:text-text-1"
              >
                Play from start
              </Link>
            ) : null}
            {trailerKey ? (
              <Hint label="Watch trailer">
                <button
                  type="button"
                  aria-label="Watch trailer"
                  className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-white/[0.12] text-text-1 hover:bg-white/[0.18]"
                  onClick={() => setTrailerOpen(true)}
                >
                  <TrailerIcon />
                </button>
              </Hint>
            ) : null}
            {find}
            {onToggleWatched ? (
              <Hint label={watchedLabel}>
                <button
                  type="button"
                  aria-label={watchedLabel}
                  className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-white/[0.12] text-base hover:bg-white/[0.18]"
                  style={{ color: watched ? '#3DD68C' : '#F2F0EB' }}
                  onClick={onToggleWatched}
                >
                  ✓
                </button>
              </Hint>
            ) : null}
            {more}
          </div>
          ) : null}
          <div className="min-h-[104px] max-w-[680px]">
            {syn ? (
              <>
                <p
                  className={`m-0 text-pretty text-base leading-relaxed text-[#D6D3CC] ${synLong && !synOpen ? 'line-clamp-3' : ''}`}
                >
                  {syn}
                </p>
                {synLong ? (
                  <button
                    type="button"
                    className="mt-1.5 inline-block text-sm font-medium text-accent hover:text-accent-hover"
                    onClick={() => setSynOpen((open) => !open)}
                  >
                    {synOpen ? 'Less' : 'More'}
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        <CastSide cast={cast} />
      </div>
      {trailerOpen && trailerKey ? <TrailerOverlay trailerKey={trailerKey} title={title} onClose={trailerClose} /> : null}
    </section>
  );
};
