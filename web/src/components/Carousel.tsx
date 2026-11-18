import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';

const navBtn = [
  'flex h-9 w-9 items-center justify-center rounded-full border border-line text-lg leading-none text-text-1',
  'hover:border-[#4A4943] hover:bg-surface-2',
].join(' ');

export const Carousel = ({
  title,
  count,
  actions,
  gapClass = 'gap-4',
  headerClass = 'mb-4',
  children,
}: {
  title: string;
  count?: string | number;
  actions?: ReactNode;
  gapClass?: string;
  headerClass?: string;
  children: ReactNode;
}) => {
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

  const go = (dir: number) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(200, el.clientWidth - 120), behavior: 'smooth' });
  };

  const showNav = canPrev || canNext;

  return (
    <section>
      {/* min-h-9: as tall as the ‹ › buttons, which only appear once the row is measured as
          overflowing; without it the header grows then and everything below jumps. */}
      <div className={`flex min-h-9 items-center gap-4 ${headerClass}`}>
        <h2 className="m-0 font-display text-[22px] font-medium">{title}</h2>
        {count != null ? <span className="font-mono text-xs text-text-3">{count}</span> : null}
        {actions || showNav ? (
          <div className="ml-auto flex items-center gap-3">
            {actions}
            {showNav ? (
              <div className="flex gap-2">
                <button type="button" className={navBtn} style={{ opacity: canPrev ? 1 : 0.3 }} title="Previous" aria-label="Previous" onClick={() => go(-1)}>‹</button>
                <button type="button" className={navBtn} style={{ opacity: canNext ? 1 : 0.3 }} title="Next" aria-label="Next" onClick={() => go(1)}>›</button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <div ref={trackRef} onScroll={sync} className={`flex overflow-x-auto scroll-smooth p-1 -m-1 ${gapClass}`}>
        {children}
      </div>
    </section>
  );
};
