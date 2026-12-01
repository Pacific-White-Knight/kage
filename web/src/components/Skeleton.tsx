import { CSSProperties, ReactNode } from 'react';
import { Carousel } from './Carousel';
import { Row } from './Row';

const range = (count: number) => Array.from({ length: count }, (_, index) => index);
const POSTER_WIDTHS = ['72%', '58%', '84%', '64%', '50%', '76%'];
const FILTER_WIDTHS = ['92px', '86px', '84px', '90px'];
const SCORE_WIDTHS = ['70px', '64px', '70px', '150px'];
const GENRE_WIDTHS = ['64px', '84px', '72px'];
const EPISODE_WIDTHS = ['34%', '42%', '28%', '38%', '30%'];

export const Bone = ({
  className = '',
  style,
  quiet = false,
  children,
}: {
  className?: string;
  style?: CSSProperties;
  quiet?: boolean;
  children?: ReactNode;
}) => (
  <div
    className={`${quiet ? 'skeleton-quiet' : 'skeleton-bone'} ${/\brounded/.test(className) ? '' : 'rounded'} ${className}`}
    style={style}
  >
    {children}
  </div>
);

export const PosterGridSkeleton = ({
  count = 18,
  variant = 'poster',
}: {
  count?: number;
  variant?: 'poster' | 'album';
}) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-5 gap-y-7">
    {range(count).map((index) => (
      <div
        key={index}
        className="skeleton-fade flex flex-col gap-2.5"
        style={{ animationDelay: `${index * 0.03}s` }}
      >
        <Bone className={`w-full ${variant === 'album' ? 'aspect-square rounded-md' : 'aspect-[2/3] rounded-lg'}`} />
        <Bone className="h-3" style={{ width: POSTER_WIDTHS[index % POSTER_WIDTHS.length] }} />
        <Bone className="h-2.5 w-[36%]" />
      </div>
    ))}
  </div>
);

export const LibrarySkeleton = () => (
  <div aria-busy="true" aria-label="Loading">
    <div className="-mx-10 mb-6 flex flex-wrap items-center gap-2 border-b border-surface-2 px-10 py-4">
      <Bone className="mr-2 h-[38px] w-[290px] rounded-lg" />
      {FILTER_WIDTHS.map((width) => (
        <Bone key={width} className="h-[38px] rounded-lg" style={{ width }} />
      ))}
      <Bone className="ml-auto h-10 w-[160px] rounded-lg" />
    </div>
    <PosterGridSkeleton count={48} />
  </div>
);

const PosterRowBones = ({ count = 8 }: { count?: number }) => (
  <>
    {range(count).map((index) => (
      <div key={index} className="skeleton-fade w-[180px] shrink-0" style={{ animationDelay: `${index * 0.03}s` }}>
        <Bone className="aspect-[2/3] w-full rounded-lg" />
        <Bone className="mt-2.5 h-3" style={{ width: POSTER_WIDTHS[index % POSTER_WIDTHS.length] }} />
        <Bone className="mt-1.5 h-2.5 w-[36%]" />
      </div>
    ))}
  </>
);

export const HomeSkeleton = () => (
  <div aria-busy="true" aria-label="Loading">
    <section className="relative overflow-hidden" style={{ minHeight: 320, height: 'min(44vh, 420px)', background: 'radial-gradient(90% 100% at 80% 0%, #16161B 0%, #0B0B0D 70%)' }}>
      <div className="relative flex h-full flex-col justify-end px-10 pb-9">
        <Bone className="mb-3.5 h-3 w-32" />
        <Bone className="mb-3.5 h-16 w-[min(520px,70%)] rounded-lg" />
        <Bone className="mb-1.5 h-4 w-56" />
        <Bone className="mb-6 h-3 w-48" />
        <div className="mb-7 flex max-w-[420px] items-center gap-3.5">
          <Bone quiet className="h-1 flex-1 rounded-sm" />
          <Bone className="h-3 w-16" />
        </div>
        <div className="flex gap-3">
          <div className="h-12 w-[150px] rounded-lg" style={{ background: '#E8BC5A1f', border: '1px solid #E8BC5A33' }} />
          <Bone quiet className="h-12 w-[148px] rounded-lg" />
        </div>
      </div>
    </section>
    <main className="flex flex-col gap-12 px-10 pb-24 pt-6">
      <Row title="Continue watching">
        {range(5).map((index) => (
          <div key={index} className="skeleton-fade w-[320px] shrink-0" style={{ animationDelay: `${index * 0.03}s` }}>
            <div className="relative">
              <Bone className="aspect-video w-full rounded-lg" />
              <div className="absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-b-lg bg-black/40">
                <Bone quiet className="h-full" style={{ width: `${32 + ((index * 17) % 48)}%` }} />
              </div>
            </div>
            <Bone className="mt-2.5 h-3.5" style={{ width: POSTER_WIDTHS[index % POSTER_WIDTHS.length] }} />
            <Bone className="mt-1.5 h-2.5 w-[40%]" />
          </div>
        ))}
      </Row>
      <Row title="Recently added movies">
        <PosterRowBones />
      </Row>
      <Row title="Recently added TV">
        <PosterRowBones />
      </Row>
    </main>
  </div>
);

export const TitleDetailSkeleton = ({ kind = 'movie' }: { kind?: 'movie' | 'tv' }) => (
  <div aria-busy="true" aria-label="Loading">
    <section className="title-hero relative overflow-hidden" style={{ background: 'radial-gradient(90% 100% at 80% 0%, #16161B 0%, #0B0B0D 70%)' }}>
      <div className="relative flex flex-wrap items-start gap-12 px-10 pb-12 pt-14">
        <div className="flex w-[300px] shrink-0 flex-col gap-3.5" style={{ flex: '0 0 300px' }}>
          <Bone className="relative flex w-full items-center justify-center rounded-[10px]" style={{ aspectRatio: '2 / 3' }}>
            <img src="/assets/medianinja-mark.png" alt="" className="h-auto w-[72px] opacity-[0.08] grayscale" />
          </Bone>
          <div className="min-h-1" />
        </div>
        <div className="flex min-w-0 max-w-[760px] flex-1 basis-[480px] flex-col">
          <Bone className="mb-4 h-[48px] w-[62%] rounded-lg" />
          <Bone className="-mt-1.5 mb-4 h-[15px] w-[38%]" />
          <Bone className="mb-4 h-3 w-[48%]" />
          <div className="mb-[18px] flex gap-5">
            {SCORE_WIDTHS.map((width, index) => (
              <Bone key={index} className="h-5" style={{ width }} />
            ))}
          </div>
          <div className="mb-6 flex gap-2">
            {GENRE_WIDTHS.map((width) => (
              <Bone key={width} className="h-7" style={{ width }} />
            ))}
          </div>
          <div className="mb-6 flex gap-3">
            <div className="h-12 w-[150px] rounded-lg" style={{ background: '#E8BC5A1f', border: '1px solid #E8BC5A33' }} />
            <Bone quiet className="h-12 w-[148px] rounded-lg" />
            <Bone quiet className="h-12 w-[110px] rounded-lg" />
            <Bone quiet className="h-12 w-12 rounded-lg" />
            <Bone quiet className="h-12 w-12 rounded-lg" />
          </div>
          <div className="flex min-h-[104px] max-w-[680px] flex-col gap-3">
            <Bone className="h-4 w-full" />
            <Bone className="h-4 w-[96%]" />
            <Bone className="h-4 w-[58%]" />
            <Bone quiet className="mt-1.5 h-3.5 w-10" />
          </div>
        </div>
        {/* Same boxes as CastSide (CastRow.tsx): it's often the hero's tallest column, so any
            difference moves everything below the hero when the page arrives. */}
        <aside className="ml-auto hidden min-w-[380px] max-w-[474px] flex-1 basis-[420px] flex-col gap-3.5 min-[1400px]:flex">
          <div className="flex min-h-9 items-center">
            <Bone className="h-3 w-20" />
          </div>
          <div
            className="grid"
            style={{
              gridAutoFlow: 'column',
              gridTemplateRows: 'repeat(2, auto)',
              gridAutoColumns: 'min(calc((100% - 42px) / 4), 108px)',
              gap: '18px 14px',
            }}
          >
            {range(8).map((index) => (
              <div key={index} className="flex min-w-0 flex-col gap-2">
                <Bone className="aspect-[2/3] w-full rounded-lg" />
                <div className="flex min-w-0 flex-col">
                  {/* A space in the name's / role's text style keeps each line's real height. */}
                  <span className="relative text-[13px] font-medium leading-snug">
                    {' '}
                    <Bone className="absolute left-0 top-1/2 h-3 w-[72%] -translate-y-1/2" />
                  </span>
                  <span className="text-xs leading-snug">{' '}</span>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </section>
    <main className="flex flex-col gap-14 px-10 pb-24 pt-4">
      {kind === 'tv' ? (
        <section>
          <div className="mb-5 flex gap-1 border-b border-surface-2">
            {range(4).map((index) => (
              <div key={index} className="px-4 py-3.5">
                <Bone className="h-3.5 w-[72px]" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            {range(5).map((index) => (
              <div
                key={index}
                className="grid items-center gap-5 p-3"
                style={{ gridTemplateColumns: '40px 224px minmax(0,1fr) 56px' }}
              >
                <Bone quiet className="h-3.5 w-4 justify-self-center" />
                <Bone className="aspect-video w-full rounded-md" />
                <div className="flex flex-col gap-2.5">
                  <Bone className="h-4" style={{ width: EPISODE_WIDTHS[index % EPISODE_WIDTHS.length] }} />
                  <Bone quiet className="h-2.5 w-[22%]" />
                  <Bone className="h-3 w-4/5" />
                </div>
                <div className="h-10 w-10 justify-self-end rounded-full border border-surface-2" />
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <div className="min-[1400px]:hidden">
        <Carousel title="Cast" gapClass="gap-6" headerClass="mb-5">
          {range(8).map((index) => (
            <div key={index} className="w-[136px] shrink-0 text-center">
              <Bone className="mx-auto mb-3 h-[136px] w-[136px] rounded-full" />
              <div className="min-h-10">
                <Bone className="mx-auto h-3.5 w-[72%]" />
              </div>
              <div className="mt-0.5 min-h-8">
                <Bone quiet className="mx-auto h-2.5 w-[48%]" />
              </div>
            </div>
          ))}
        </Carousel>
      </div>
      {/* A movie's first row may be its collection or "More like this": unknown until it loads,
          so the title is a bone rather than a name that then changes. */}
      <PosterRowSkeleton title={kind === 'tv' ? 'More like this' : null} />
    </main>
  </div>
);

/**
 * Poster cards as a detail page's rows lay them out (180 px, title line, sub line). The two lines
 * use PosterCard's own text classes around a space, so they're exactly as tall as the real lines
 * (the mono sub line's height comes from the font, not a fixed value).
 */
const DetailPosterBones = ({ count }: { count: number }) => (
  <>
    {range(count).map((index) => (
      <div key={index} className="skeleton-fade w-[180px] shrink-0" style={{ animationDelay: `${index * 0.03}s` }}>
        <Bone className="aspect-[2/3] w-full rounded-lg" />
        <div className="relative mt-2.5 text-sm font-medium">
          {' '}
          <Bone className="absolute left-0 top-1/2 h-3.5 -translate-y-1/2" style={{ width: POSTER_WIDTHS[index % POSTER_WIDTHS.length] }} />
        </div>
        <div className="relative mt-0.5 font-mono text-[11px]">
          {' '}
          <Bone quiet className="absolute left-0 top-1/2 h-[11px] w-[36%] -translate-y-1/2" />
        </div>
      </div>
    ))}
  </>
);

/**
 * A detail page's poster row while it loads (More like this, the collection), at the real row's
 * height so nothing below it moves when the cards arrive.
 */
export const PosterRowSkeleton = ({ title, count = 7 }: { title: string | null; count?: number }) => (
  <div aria-busy="true" aria-label={title ? `Loading ${title}` : 'Loading'}>
    {title ? (
      <Carousel title={title}>
        <DetailPosterBones count={count} />
      </Carousel>
    ) : (
      // Carousel's header and track boxes, with a bone where the title goes.
      <section>
        <div className="mb-4 flex min-h-9 items-center gap-4">
          <Bone className="h-[22px] w-48 rounded-md" />
        </div>
        <div className="-m-1 flex gap-4 overflow-hidden p-1">
          <DetailPosterBones count={count} />
        </div>
      </section>
    )}
  </div>
);

export const AlbumDetailSkeleton = () => (
  <main className="px-10 pb-24 pt-10" aria-busy="true" aria-label="Loading">
    <div className="flex flex-col gap-8 lg:flex-row">
      <Bone className="relative flex h-64 w-64 shrink-0 items-center justify-center rounded-md">
        <img src="/assets/medianinja-mark.png" alt="" className="h-auto w-14 opacity-[0.08] grayscale" />
      </Bone>
      <div className="flex-1">
        <Bone className="mb-3 h-3 w-16" />
        <Bone className="h-14 w-[min(420px,80%)] rounded-lg" />
        <Bone className="mt-3 h-3 w-40" />
        <div className="mt-6 h-12 w-36 rounded-lg" style={{ background: '#E8BC5A1f', border: '1px solid #E8BC5A33' }} />
        <div className="mt-8 flex flex-col gap-1">
          {range(8).map((index) => (
            <div key={index} className="grid grid-cols-[40px_minmax(0,1fr)_56px] items-center gap-4 px-3 py-3">
              <Bone quiet className="mx-auto h-3 w-4" />
              <Bone className="h-3.5" style={{ width: POSTER_WIDTHS[index % POSTER_WIDTHS.length] }} />
              <Bone quiet className="ml-auto h-3 w-8" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </main>
);

const TRACK_WIDTHS = ['46%', '58%', '38%', '52%', '44%', '34%'];

/** A movie's soundtrack while it's being looked up online (OnlineSoundtrackSection): same shape as the card. */
export const SoundtrackSkeleton = () => (
  <section aria-busy="true" aria-label="Loading soundtrack">
    <div className="mb-4 flex items-center gap-4">
      <h2 className="m-0 font-display text-[22px] font-medium">Soundtrack</h2>
    </div>
    <div className="flex flex-wrap items-start gap-7 rounded-xl border border-line bg-surface-1 p-5">
      <Bone className="aspect-square w-[180px] shrink-0 rounded-lg" />
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-2">
            <Bone className="h-[18px] w-40" />
            <Bone className="h-3.5 w-72 max-w-full" />
            <Bone className="mt-1 h-3 w-36" />
          </div>
          <div className="flex flex-wrap gap-2">
            {[78, 118, 72, 104].map((width) => <Bone key={width} className="h-8 rounded-full" style={{ width }} />)}
          </div>
        </div>
        <div className="flex flex-col border-t border-line pt-2">
          {TRACK_WIDTHS.map((width, index) => (
            <div key={index} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3.5 py-[11px]">
              <Bone className="ml-auto h-3 w-4" />
              <Bone className="h-3.5" style={{ width }} />
              <Bone className="h-3 w-9" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </section>
);
