import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { heroBackdrop, progressRatio, scoreTone, titleSizeFor } from '../lib/format';
import { IPlayVersion } from '../types';
import { PlayVersionButton } from './PlayVersionButton';

const SYN_CLAMP = 260;

export const TitleHero = ({
  kind = 'movie',
  kindLabel,
  title,
  posterUrl,
  credit,
  meta,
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
  trailerUrl,
  watched,
  onToggleWatched,
  watchedTitle,
  progress,
  timeLeft,
  synopsis,
  more,
}: {
  kind?: 'movie' | 'tv';
  kindLabel?: string;
  title: string;
  posterUrl?: string | null;
  credit?: string;
  meta: string[];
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
  trailerUrl?: string | null;
  watched?: boolean;
  onToggleWatched?: () => void;
  watchedTitle?: string;
  progress?: { position: number; duration: number } | null;
  timeLeft?: string;
  synopsis?: string | null;
  more?: ReactNode;
}) => {
  const ratio = progress ? progressRatio(progress.position, progress.duration) : 0;
  const showProgress = Boolean(progress && ratio > 0 && ratio < 1);
  const showWatchedBadge = Boolean(watched) && !showProgress;
  const syn = synopsis || '';
  const synLong = syn.length > SYN_CLAMP;
  const [synOpen, setSynOpen] = useState(false);
  const [mine, setMine] = useState(0);
  const chips = scores || [];

  useEffect(() => { setSynOpen(false); }, [title]);

  useEffect(() => {
    if (!ratingKey) {
      setMine(0);
      return;
    }
    try {
      const raw = localStorage.getItem(`mn-rating:${ratingKey}`);
      setMine(raw ? Number(raw) || 0 : 0);
    } catch {
      setMine(0);
    }
  }, [ratingKey]);

  const setStars = (n: number) => {
    const next = mine === n ? 0 : n;
    setMine(next);
    if (!ratingKey) return;
    try {
      if (next) localStorage.setItem(`mn-rating:${ratingKey}`, String(next));
      else localStorage.removeItem(`mn-rating:${ratingKey}`);
    } catch {
      /* ignore */
    }
  };

  return (
    <section className="title-hero relative overflow-hidden">
      <div className="absolute inset-0" style={{ background: heroBackdrop(title, kind) }} />
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(90deg,#0B0B0D 0%,#0B0B0Dd9 38%,#0B0B0D33 75%),linear-gradient(0deg,#0B0B0D 0%,#0B0B0D00 45%)' }}
      />
      <div className="relative mx-auto flex max-w-[1440px] flex-wrap items-start gap-12 px-10 pb-12 pt-14">
        <div className="flex w-[300px] shrink-0 flex-col gap-3.5" style={{ flex: '0 0 300px' }}>
          <div className={`relative overflow-hidden rounded-[10px] shadow-[0_24px_60px_#00000080] ${posterUrl ? '' : 'art-edge'}`} style={{ aspectRatio: '2 / 3' }}>
            {posterUrl ? (
              <img src={posterUrl} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" />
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
          {showWatchedBadge ? (
            <div className="flex items-center justify-center gap-2 text-sm text-success">
              ✓ <span className="text-text-1">Watched</span>
            </div>
          ) : null}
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
            {meta.filter(Boolean).map((item) => <span key={item}>{item}</span>)}
            {rating ? (
              <span className="whitespace-nowrap rounded border border-[#4A4943] px-1.5 py-px text-text-1">{rating}</span>
            ) : null}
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
              {ratingKey ? (
                <div className="flex items-center gap-2">
                  <span className="whitespace-nowrap text-[13px] text-text-2">{mine ? 'Your rating' : 'Rate'}</span>
                  <div className="flex gap-0.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        title={`${n} star${n > 1 ? 's' : ''}`}
                        className="px-0.5 text-lg leading-none hover:text-accent-hover"
                        style={{ color: n <= mine ? '#E8BC5A' : '#4A4943' }}
                        onClick={() => setStars(n)}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          {genres?.length ? (
            <div className="mb-6 flex flex-wrap gap-2">
              {genres.map((genre) => (
                <span key={genre} className="flex h-7 items-center rounded bg-white/[0.08] px-2.5 text-[13px]">{genre}</span>
              ))}
            </div>
          ) : null}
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
            {restartTo ? (
              <Link
                to={restartTo}
                className="inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium text-text-1 hover:bg-white/[0.18] hover:text-text-1"
              >
                Play from start
              </Link>
            ) : null}
            {trailerUrl ? (
              <a
                href={trailerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-12 items-center whitespace-nowrap rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium text-text-1 hover:bg-white/[0.18] hover:text-text-1"
              >
                Trailer
              </a>
            ) : null}
            {onToggleWatched ? (
              <button
                type="button"
                title={watchedTitle || (watched ? 'Mark unwatched' : 'Mark watched')}
                className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-white/[0.12] text-base hover:bg-white/[0.18]"
                style={{ color: watched ? '#3DD68C' : '#F2F0EB' }}
                onClick={onToggleWatched}
              >
                ✓
              </button>
            ) : null}
            {more}
          </div>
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
      </div>
    </section>
  );
};
