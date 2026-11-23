import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { searchOpen, searchSourceUrl, useSearchSources } from '../lib/search-sources';
import { useAuth } from '../store/auth';
import { SearchSourceKind } from '../types';
import { Menu } from './Menu';

const BUTTON = 'inline-flex h-12 items-center gap-2 whitespace-nowrap rounded-lg bg-white/[0.12] px-5 text-[15px] font-medium text-text-1 hover:bg-white/[0.18]';

const DownIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ITEM = 'flex h-[38px] w-full items-center gap-3 rounded-md px-3 text-sm hover:bg-surface-3';

/**
 * "Find download" as a section of the library detail pages' ⋯ menu (admins): one item per search site, then a divider.
 * `onPick` closes the menu.
 */
export const FindDownloadMenuItems = ({ kind, title, year, onPick }: {
  kind: SearchSourceKind;
  title: string;
  year?: number | null;
  onPick: () => void;
}) => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  const all = useSearchSources(admin);
  if (!admin || !all) return null;
  const sources = all.filter((row) => row.kinds.includes(kind));
  const searchYear = kind === 'movie' ? year : null;

  return (
    <>
      <div className="px-3 pb-1 pt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-text-3">Find download</div>
      {sources.length ? sources.map((row) => (
        <button
          key={row.id}
          type="button"
          className={ITEM}
          title={`Search ${row.name} for “${title}”`}
          onClick={() => { onPick(); searchOpen(searchSourceUrl(row.url, title, searchYear)); }}
        >
          <span className="min-w-0 flex-1 truncate text-left">{row.name}</span>
          <span className="font-mono text-[11px] text-text-3">↗</span>
        </button>
      )) : (
        <Link to="/settings#sources" className={`${ITEM} text-text-2 hover:text-text-1`} onClick={onPick}>
          Add search sites…
        </Link>
      )}
      <div className="mx-1 my-1.5 h-px bg-line" />
    </>
  );
};

/**
 * The TMDB detail pages' "Find download" button (admins; library pages put it in the ⋯ menu): opens a search site from Settings > Search sites in
 * the browser, searched for this title. One site opens straight away; more pick from a menu.
 */
export const FindDownloadButton = ({ kind, title, year }: { kind: SearchSourceKind; title: string; year?: number | null }) => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  const all = useSearchSources(admin);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!admin || !all) return null;
  const sources = all.filter((row) => row.kinds.includes(kind));
  const one = sources.length === 1 ? sources[0] : null;
  // Shows' release names don't carry a year ("ALF S01"): {year} is for movies.
  const searchYear = kind === 'movie' ? year : null;

  return (
    <Menu open={open} onClose={close}>
      <button
        type="button"
        className={BUTTON}
        title={one ? `Search ${one.name} for “${title}”` : undefined}
        style={{ background: open ? '#ffffff2e' : undefined }}
        onClick={() => {
          if (one) searchOpen(searchSourceUrl(one.url, title, searchYear));
          else setOpen((was) => !was);
        }}
      >
        <DownIcon />
        Find download
      </button>
      {open ? (
        <div className="absolute left-0 top-14 z-10 w-[260px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
          {sources.length ? (
            <>
              <div className="px-3 pb-1 pt-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Search on</div>
              {sources.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="flex h-[38px] w-full items-center gap-3 rounded-md px-3 text-sm hover:bg-surface-3"
                  onClick={() => { setOpen(false); searchOpen(searchSourceUrl(row.url, title, searchYear)); }}
                >
                  <span className="min-w-0 flex-1 truncate text-left">{row.name}</span>
                  <span className="font-mono text-[11px] text-text-3">↗</span>
                </button>
              ))}
            </>
          ) : (
            <p className="m-0 px-3 py-2 text-[13px] text-text-2">
              No search sites for {kind === 'movie' ? 'movies' : 'TV'} yet.
            </p>
          )}
          <div className="mx-1 my-1.5 h-px bg-line" />
          <Link
            to="/settings#sources"
            className="flex h-[38px] w-full items-center rounded-md px-3 text-sm text-text-2 hover:bg-surface-3 hover:text-text-1"
            onClick={() => setOpen(false)}
          >
            Edit search sites…
          </Link>
        </div>
      ) : null}
    </Menu>
  );
};
