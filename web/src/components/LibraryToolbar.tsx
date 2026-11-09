import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Menu } from './Menu';

export const LibraryToolbar = ({
  children,
  dense = false,
}: {
  children: ReactNode;
  dense?: boolean;
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return undefined;
    const apply = () => parent.style.setProperty('--mn-toolbar-h', `${el.offsetHeight}px`);
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    apply();
    return () => {
      ro.disconnect();
      parent.style.removeProperty('--mn-toolbar-h');
    };
  }, []);

  return (
    <div
      ref={ref}
      className={[
        'sticky z-[9] flex flex-wrap items-center gap-2 border-b border-surface-2 bg-[#0B0B0Dee] px-10 py-4 backdrop-blur-[12px]',
        // No negative top margin: in the app's scroll container a -1px margin made Chromium's GPU-side
        // sticky offset fall short at 150% scaling, leaving a strip of posters showing above the bar.
        'top-[var(--mn-header-h,4rem)] -mx-10',
        dense ? 'mb-4' : 'mb-6',
      ].join(' ')}
    >
      {children}
    </div>
  );
};

export const LibrarySegment = ({
  options,
  tall = false,
}: {
  options: Array<{ key: string; label: string; on: boolean; onPick: () => void }>;
  tall?: boolean;
}) => (
  <div className="mr-2 flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
    {options.map((opt) => (
      <button
        key={opt.key}
        type="button"
        className={`flex items-center whitespace-nowrap rounded-md font-medium ${tall ? 'h-8 px-3.5 text-[13px]' : 'h-[30px] px-3 text-[13px]'}`}
        style={{ background: opt.on ? '#E8BC5A' : 'transparent', color: opt.on ? '#1A1200' : '#A8A6A0' }}
        onClick={opt.onPick}
      >
        {opt.label}
      </button>
    ))}
  </div>
);

export const LibrarySort = ({
  open,
  label,
  options,
  widthClass = 'w-[220px]',
  onToggle,
  onClose,
}: {
  open: boolean;
  label: string;
  options: Array<{ key: string; label: string; color: string; mark: string; onPick: () => void }>;
  widthClass?: string;
  onToggle: () => void;
  onClose: () => void;
}) => (
  <Menu open={open} onClose={onClose}>
    <button
      type="button"
      className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-line px-3.5 text-sm hover:bg-surface-1"
      onClick={onToggle}
    >
      <span className="text-text-3">Sort</span>
      <span>{label}</span>
      <span className="text-text-3">▾</span>
    </button>
    {open ? (
      <div className={`absolute right-0 top-[46px] z-[6] ${widthClass} rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]`}>
        {options.map((opt) => (
          <button
            key={opt.key}
            type="button"
            className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
            style={{ color: opt.color }}
            onClick={opt.onPick}
          >
            <span className="flex-1 text-left">{opt.label}</span>
            <span className="font-mono text-xs text-accent">{opt.mark}</span>
          </button>
        ))}
      </div>
    ) : null}
  </Menu>
);

export const FilterMenu = ({
  label,
  count,
  open,
  active,
  align = 'left',
  items,
  searchable = false,
  onToggle,
  onClose,
  onPick,
  onClear,
}: {
  label: string;
  count: number;
  open: boolean;
  active: boolean;
  align?: 'left' | 'right';
  items: Array<{ value: string; label: string; n?: number; on: boolean; color: string; ring: string; box: string }>;
  searchable?: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (value: string) => void;
  onClear: () => void;
}) => {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (!searchable) return undefined;
    const id = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open, searchable]);
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? items.filter((item) => item.label !== '(all)' && item.label.toLowerCase().includes(needle))
    : items;
  return (
    <Menu open={open} onClose={onClose}>
      <button
        type="button"
        className="flex h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium"
        style={{
          background: active ? '#E8BC5A' : (open ? '#1C1C21' : 'transparent'),
          color: active ? '#1A1200' : '#F2F0EB',
          borderColor: active ? '#E8BC5A' : '#2E2E36',
        }}
        onClick={onToggle}
      >
        {active ? `${label} · ${count}` : label}
        <span className="text-[10px] opacity-70">▾</span>
      </button>
      {open ? (
        <div className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-11 z-[7] flex max-h-[380px] min-w-[230px] flex-col overflow-hidden rounded-[10px] border border-line bg-surface-2 shadow-[0_16px_40px_#00000099] ${searchable ? 'min-w-[260px]' : ''}`}>
          {searchable ? (
            <div className="shrink-0 border-b border-line p-1.5">
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  event.stopPropagation();
                  if (query) setQuery('');
                  else onClose();
                }}
                placeholder={`Search ${label.toLowerCase()}`}
                aria-label={`Search ${label.toLowerCase()}`}
                className="h-8 w-full rounded-md border border-line bg-surface-1 px-2.5 text-[13px] text-text-1 outline-none placeholder:text-text-3 focus:border-accent"
              />
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {shown.map((item) => (
              <button
                key={item.value}
                type="button"
                className="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
                style={{ color: item.color }}
                onClick={() => onPick(item.value)}
              >
                <span
                  className="flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-[10px] leading-none text-accent-on"
                  style={{ borderColor: item.ring, background: item.box }}
                >
                  {item.on ? '✓' : ''}
                </span>
                <span className="flex-1 whitespace-nowrap text-left">{item.label}</span>
                {item.n != null ? <span className="font-mono text-[11px] text-text-3">{item.n}</span> : null}
              </button>
            ))}
            {searchable && needle && !shown.length ? (
              <div className="px-2.5 py-2 text-[13px] text-text-3">No matching {label.toLowerCase()}</div>
            ) : null}
            {active ? (
              <button
                type="button"
                className="mt-1.5 w-full border-t border-line px-2.5 pb-1 pt-2.5 text-left text-[13px] text-accent"
                onClick={onClear}
              >
                Clear {label.toLowerCase()}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Menu>
  );
};
