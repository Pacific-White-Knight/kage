import { postPlayGlow, posterTone } from '../lib/format';
import { PosterCard } from './PosterCard';
import { artSized } from '../lib/art';

export interface IPostPlayRow {
  id: string;
  title: string;
  meta: string;
  imageUrl?: string | null;
  to?: string;
  onPick: () => void;
}

export const PostPlayScreen = ({
  finishedTag,
  finishedLabel,
  onBack,
  onReplay,
  kicker,
  title,
  meta,
  synopsis,
  imageUrl,
  playLabel,
  secondaryLabel,
  onSecondary,
  onPlay,
  counting,
  countLeft,
  countTotal = 10,
  autoplayOn,
  autoplayLabel,
  autoplaySub,
  onToggleAutoplay,
  rowTitle,
  rows,
  posters = false,
}: {
  finishedTag: string;
  finishedLabel: string;
  onBack: () => void;
  onReplay: () => void;
  kicker: string;
  title: string;
  meta: string;
  synopsis?: string | null;
  imageUrl?: string | null;
  playLabel: string;
  secondaryLabel: string;
  onSecondary: () => void;
  onPlay: () => void;
  counting: boolean;
  countLeft: number;
  countTotal?: number;
  autoplayOn: boolean;
  autoplayLabel: string;
  autoplaySub: string;
  onToggleAutoplay: () => void;
  rowTitle: string;
  rows: IPostPlayRow[];
  posters?: boolean;
}) => {
  const ring = 257.6;
  const offset = ring * (1 - Math.max(0, countLeft) / countTotal);
  const fill = counting ? `${((countTotal - countLeft) / countTotal) * 100}%` : '0%';

  return (
    <div className="absolute inset-0 z-40 flex cursor-default flex-col overflow-y-auto bg-bg">
      <div className="pointer-events-none absolute inset-0" style={{ background: postPlayGlow(title) }} />
      <div className="mn-titlebar-space" />
      <div className="relative flex items-center gap-4 px-8 py-6">
        <button
          type="button"
          title="Back"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#F2F0EB] hover:bg-white/[0.12]"
          onClick={onBack}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <div className="min-w-0">
          <div className="font-mono text-[11px] tracking-[0.08em] text-success">{finishedTag}</div>
          <div className="truncate text-[15px] text-[#D6D3CC]">{finishedLabel}</div>
        </div>
        <button
          type="button"
          className="ml-auto flex h-10 items-center gap-2 rounded-[20px] border border-line px-4 pl-3 text-sm font-medium hover:bg-white/[0.08]"
          onClick={onReplay}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4v4h4" /></svg>
          Replay
        </button>
      </div>

      <div className="relative mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center gap-14 px-12 pb-12 pt-4">
        <div
          className="grid items-center gap-10"
          style={{ gridTemplateColumns: posters ? 'minmax(0,240px) minmax(0,1fr)' : 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))' }}
        >
          <button
            type="button"
            className={`relative flex items-center justify-center overflow-hidden rounded-xl shadow-[0_30px_80px_#000000b3] transition-[box-shadow] hover:shadow-[0_30px_80px_#000000b3,0_0_0_1px_#E8BC5A66] ${imageUrl ? '' : 'art-edge'} ${posters ? 'aspect-[2/3] w-full max-w-[240px]' : 'aspect-video'}`}
            style={{ background: imageUrl ? '#141417' : posterTone(title, 0.06, 0.44) }}
            onClick={onPlay}
          >
            {imageUrl ? <img src={artSized(imageUrl, 360)} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" /> : null}
            <div className="relative flex h-[88px] w-[88px] items-center justify-center rounded-full bg-[#0B0B0D99] backdrop-blur-sm">
              {counting ? (
                <svg width="88" height="88" viewBox="0 0 88 88" className="absolute inset-0 -rotate-90">
                  <circle cx="44" cy="44" r="41" fill="none" stroke="#ffffff26" strokeWidth="3" />
                  <circle
                    cx="44"
                    cy="44"
                    r="41"
                    fill="none"
                    stroke="#E8BC5A"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray="257.6"
                    strokeDashoffset={offset}
                    style={{ transition: 'stroke-dashoffset 1s linear' }}
                  />
                </svg>
              ) : null}
              <svg width="30" height="30" viewBox="0 0 24 24" fill="#F2F0EB" className="ml-1"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
            </div>
          </button>
          <div className="flex min-w-0 flex-col gap-5">
            <div className="flex flex-col gap-2.5">
              <span className="font-mono text-xs tracking-[0.08em] text-accent">{kicker}</span>
              <div className="text-balance font-display text-[40px] font-bold leading-[1.05] tracking-[-0.02em]">{title}</div>
              {meta ? <span className="font-mono text-[13px] text-text-2">{meta}</span> : null}
              {synopsis ? <p className="mt-1 max-w-[52ch] text-pretty text-[15px] leading-relaxed text-[#D6D3CC]">{synopsis}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                className="relative flex h-12 min-w-[180px] items-center justify-center overflow-hidden rounded-lg bg-accent px-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover"
                onClick={onPlay}
              >
                <div className="absolute inset-y-0 left-0 bg-black/15" style={{ width: fill, transition: 'width 1s linear' }} />
                <span className="relative">{playLabel}</span>
              </button>
              <button
                type="button"
                className="flex h-12 items-center rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium text-[#F2F0EB] hover:bg-white/[0.18]"
                onClick={onSecondary}
              >
                {secondaryLabel}
              </button>
            </div>
            <button type="button" className="flex w-fit items-center gap-3 text-left" onClick={onToggleAutoplay}>
              <span
                className="relative h-5 w-9 shrink-0 rounded-[10px] transition-colors duration-150"
                style={{ background: autoplayOn ? '#E8BC5A' : '#3A3A42' }}
              >
                <span
                  className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#F2F0EB] transition-transform duration-150"
                  style={{ transform: autoplayOn ? 'translateX(16px)' : 'translateX(0)' }}
                />
              </span>
              <span className="flex flex-col items-start gap-0.5">
                <span className="text-sm">{autoplayLabel}</span>
                <span className="font-mono text-[11px] text-text-3">{autoplaySub}</span>
              </span>
            </button>
          </div>
        </div>

        {rows.length ? (
          <div className="flex flex-col gap-4">
            <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">{rowTitle}</div>
            {posters ? (
              <div className="flex flex-wrap gap-4">
                {rows.map((row) => (
                  <PosterCard
                    key={row.id}
                    to={row.to || `/movies/${row.id}`}
                    title={row.title}
                    subtitle={row.meta}
                    imageUrl={row.imageUrl}
                  />
                ))}
              </div>
            ) : (
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
                {rows.map((row) => (
                  <button key={row.id} type="button" className="group flex w-full min-w-0 flex-col gap-2.5 rounded-[10px] text-left" onClick={row.onPick}>
                    <div
                      className={`relative aspect-video w-full overflow-hidden rounded-lg transition-[box-shadow] group-hover:shadow-[0_0_0_1px_#E8BC5A66] ${row.imageUrl ? '' : 'art-edge'}`}
                      style={{ background: row.imageUrl ? '#141417' : posterTone(row.title) }}
                    >
                      {row.imageUrl ? <img src={artSized(row.imageUrl, 240)} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" /> : null}
                    </div>
                    <div className="w-full min-w-0 overflow-hidden">
                      <div className="truncate text-sm font-medium">{row.title}</div>
                      <div className="truncate font-mono text-[11px] text-text-3">{row.meta}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
