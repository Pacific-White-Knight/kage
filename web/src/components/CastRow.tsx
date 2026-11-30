import { CSSProperties, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { posterTone } from '../lib/format';
import { ICastMember } from '../types';
import { Carousel } from './Carousel';
import { Bone } from './Skeleton';
import { artSized } from '../lib/art';

const SIDE_COL = 'min(calc((100% - 42px) / 4), 108px)';

/** Opens the person page when we know their TMDB id; otherwise just the content. */
const PersonLink = ({ member, className, style, children }: {
  member: ICastMember;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) => (member.id ? (
  <Link to={`/people/${member.id}`} className={`text-text-1 hover:text-text-1 ${className || ''}`} style={style}>{children}</Link>
) : (
  <div className={className} style={style}>{children}</div>
));

const CastPhoto = ({ member }: { member: ICastMember }) => {
  const [ready, setReady] = useState(!member.photoUrl);
  useEffect(() => { setReady(!member.photoUrl); }, [member.photoUrl]);
  return (
    <div
      className="cast relative mx-auto mb-3 h-[136px] w-[136px] overflow-hidden rounded-full transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A]"
      style={member.photoUrl ? undefined : { background: posterTone(member.name, 0.03, 0.44) }}
    >
      {member.photoUrl ? (
        <>
          {ready ? null : <Bone className="absolute inset-0 rounded-full" />}
          <img
            src={artSized(member.photoUrl, 136)}
            alt=""
            className={`art-edge ${ready ? '' : 'opacity-0'}`}
            onLoad={() => setReady(true)}
          />
        </>
      ) : null}
    </div>
  );
};

/** Portrait card (2:3 photo, name, character on hover): the wide cast grid and episode guest stars. */
export const CastPortrait = ({ member, roleShown = false }: { member: ICastMember; roleShown?: boolean }) => (
  <PersonLink member={member} className="group flex min-w-0 flex-col gap-2" style={{ scrollSnapAlign: 'start' }}>
    {/* Ring lives on this wrapper so overflow / filter on the still cannot clip it. Faces are
        dimmed until hovered; nothing is laid over the face (the character shows below). */}
    <div className="rounded-lg transition-[box-shadow] duration-150 group-hover:shadow-[0_0_0_2px_#E8BC5A]">
      <div
        className="relative aspect-[2/3] overflow-hidden rounded-lg outline outline-1 -outline-offset-1 outline-white/10 transition-[filter] duration-150 [filter:brightness(0.85)] group-hover:[filter:brightness(1)]"
        style={member.photoUrl ? undefined : { background: posterTone(member.name, 0.06, 0.36) }}
      >
        {member.photoUrl ? (
          <img src={artSized(member.photoUrl, 120)} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover object-[50%_20%]" />
        ) : null}
      </div>
    </div>
    <div className="flex min-w-0 flex-col" title={member.role ? `${member.name} as ${member.role}` : member.name}>
      <span className="truncate text-[13px] font-medium leading-snug">{member.name}</span>
      {/* The character appears on hover; the line keeps its space so the grid doesn't jump. */}
      <span className={`truncate text-xs leading-snug text-text-3 ${roleShown ? '' : 'opacity-0 transition-opacity duration-150 group-hover:opacity-100'}`}>
        {member.role || ' '}
      </span>
    </div>
  </PersonLink>
);

const sideNav = [
  'flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.18] bg-[#0B0B0D99] text-lg leading-none text-text-1',
  'hover:border-[#4A4943] hover:bg-surface-2',
].join(' ');

/** Two-row portrait carousel for the title hero (wide layout, 1400px+). */
export const CastSide = ({ cast }: { cast?: ICastMember[] | null }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const sync = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanPrev(el.scrollLeft > 4);
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(sync);
    const observeAll = () => {
      ro.disconnect();
      ro.observe(el);
      Array.from(el.children).forEach((child) => ro.observe(child));
      sync();
    };
    const mo = new MutationObserver(observeAll);
    mo.observe(el, { childList: true });
    observeAll();
    window.addEventListener('resize', sync);
    const settle = window.setTimeout(sync, 50);
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener('resize', sync);
      ro.disconnect();
      mo.disconnect();
    };
  }, [sync]);

  if (!cast?.length) return null;
  const showNav = canPrev || canNext;

  const go = (dir: number) => {
    const el = trackRef.current;
    if (!el) return;
    // One page = the visible columns plus a gap (clientWidth includes the 4px padding each side).
    el.scrollBy({ left: dir * (el.clientWidth - 8 + 14), behavior: 'smooth' });
  };

  return (
    <aside className="ml-auto hidden min-w-[380px] max-w-[474px] flex-1 basis-[420px] flex-col gap-3.5 min-[1400px]:flex">
      <div className="flex min-h-9 items-center gap-2.5">
        <h2 className="m-0 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-text-3">
          Cast · {cast.length}
        </h2>
        {showNav ? (
          <div className="ml-auto flex gap-2">
            <button type="button" className={sideNav} style={{ opacity: canPrev ? 1 : 0.3 }} title="Previous" aria-label="Previous" onClick={() => go(-1)}>‹</button>
            <button type="button" className={sideNav} style={{ opacity: canNext ? 1 : 0.3 }} title="Next" aria-label="Next" onClick={() => go(1)}>›</button>
          </div>
        ) : null}
      </div>
      <div
        ref={trackRef}
        onScroll={sync}
        className="grid overflow-x-auto scroll-smooth p-1 -m-1"
        style={{
          gridAutoFlow: 'column',
          // Two rows only once there are more than fit in one (4): 2-3 people sit side by side.
          gridTemplateRows: cast.length > 4 ? 'repeat(2, auto)' : 'auto',
          gridAutoColumns: SIDE_COL,
          gap: '18px 14px',
          scrollSnapType: 'x mandatory',
          // Snap inside the 4px padding, not at the scroller's edge: otherwise the hover ring of
          // the first / last visible column is cut off after scrolling.
          scrollPaddingInline: '4px',
        }}
      >
        {cast.map((member, index) => (
          <CastPortrait key={`${member.name}:${member.role}:${index}`} member={member} />
        ))}
      </div>
    </aside>
  );
};

export const CastRow = ({ cast }: { cast?: ICastMember[] | null }) => {
  if (!cast?.length) return null;
  return (
    <div className="min-[1400px]:hidden">
      <Carousel title="Cast" gapClass="gap-6" headerClass="mb-5">
        {cast.map((member, index) => (
          <PersonLink key={`${member.name}:${member.role}:${index}`} member={member} className="block w-[136px] shrink-0 text-center">
            <CastPhoto member={member} />
            <div className="line-clamp-2 min-h-10 text-sm font-medium leading-snug">{member.name}</div>
            <div className="mt-0.5 line-clamp-2 min-h-8 text-xs leading-snug text-text-3">{member.role}</div>
          </PersonLink>
        ))}
      </Carousel>
    </div>
  );
};
