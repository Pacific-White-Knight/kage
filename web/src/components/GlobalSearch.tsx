import { KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getJson } from '../api';
import { posterTone } from '../lib/format';
import { ISearchGroup, ISearchItem, ISearchQuickResult, SearchKind } from '../types';
import { artSized } from '../lib/art';

type Tab = 'all' | 'movie' | 'tv' | 'music' | 'person';
type GroupKey = 'movies' | 'shows' | 'episodes' | 'music' | 'people';

const DEBOUNCE_MS = 150;
const ALL_TAB_LIMIT = 3;
const RECENT_KEY = 'mn-recent-searches';
const RECENT_MAX = 5;

const TABS: Array<[Tab, string]> = [['all', 'All'], ['movie', 'Movies'], ['tv', 'TV'], ['music', 'Music'], ['person', 'People']];
const GROUPS: Array<[GroupKey, string, Tab]> = [
  ['movies', 'Movies', 'movie'],
  ['shows', 'TV shows', 'tv'],
  ['episodes', 'Episodes', 'tv'],
  ['music', 'Music', 'music'],
  ['people', 'People', 'person'],
];
const TAG: Record<SearchKind, string> = {
  movie: 'MOVIE', show: 'SHOW', episode: 'EPISODE', album: 'ALBUM', artist: 'ARTIST', track: 'TRACK', person: 'PERSON',
};

const recentLoad = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((row) => typeof row === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
};

const recentSave = (list: string[]) => {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
};

/** Splits a title around the first case-insensitive occurrence of the query for highlighting. */
const highlight = (title: string, q: string) => {
  const at = q ? title.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return { pre: title, hit: '', post: '' };
  return { pre: title.slice(0, at), hit: title.slice(at, at + q.length), post: title.slice(at + q.length) };
};

const thumbShape = (kind: SearchKind) => {
  if (kind === 'episode') return { w: 56, h: 32, round: false };
  if (kind === 'person' || kind === 'artist') return { w: 44, h: 44, round: true };
  if (kind === 'album' || kind === 'track') return { w: 44, h: 44, round: false };
  return { w: 36, h: 54, round: false };
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((word) => word[0]).slice(0, 2).join('').toUpperCase();

const Thumb = ({ item }: { item: ISearchItem }) => {
  const shape = thumbShape(item.kind);
  const style = {
    width: shape.w,
    height: shape.h,
    borderRadius: shape.round ? '50%' : 4,
    background: item.imageUrl ? '#1C1C21' : posterTone(item.title, shape.round ? 0.05 : 0.06, shape.round ? 0.58 : 0.42),
  };
  return (
    <div className="flex h-14 w-14 shrink-0 items-center justify-center">
      <div
        className="flex items-center justify-center overflow-hidden font-display text-base font-bold text-white/80 outline outline-1 -outline-offset-1 outline-white/[0.08]"
        style={style}
      >
        {item.imageUrl
          ? <img src={artSized(item.imageUrl, 64)} alt="" loading="lazy" className="h-full w-full object-cover" />
          : (shape.round ? initials(item.title) : '')}
      </div>
    </div>
  );
};

/**
 * Top-bar "search everything" box with a live results panel. Results come from
 * GET /api/search/quick; Enter with nothing highlighted opens the full search page.
 */
export const GlobalSearch = ({ compact, slashShortcut }: { compact?: boolean; slashShortcut?: boolean }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<ISearchQuickResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<string[]>(recentLoad);
  const query = q.trim();
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';

  useEffect(() => {
    if (!query) {
      seq.current += 1;
      setResults(null);
      setLoading(false);
      return undefined;
    }
    const id = seq.current + 1;
    seq.current = id;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void getJson<ISearchQuickResult>(`/api/search/quick?q=${encodeURIComponent(query)}`)
        .then((data) => { if (id === seq.current) setResults(data); })
        .catch(() => { if (id === seq.current) setResults(null); })
        .finally(() => { if (id === seq.current) setLoading(false); });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => { setActive(0); }, [results]);

  // Close on navigation and on clicks outside the box.
  useEffect(() => { setOpen(false); }, [location.pathname, location.search]);
  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const focus = () => {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      };
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        focus();
        return;
      }
      if (event.key !== '/' || !slashShortcut) return;
      const tag = (event.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (event.target as HTMLElement)?.isContentEditable) return;
      focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slashShortcut]);

  const groupOf = (key: GroupKey): ISearchGroup => results?.[key] || { total: 0, items: [] };
  const tabTotal = (key: Tab) => {
    if (!results) return 0;
    if (key === 'movie') return results.movies.total;
    if (key === 'tv') return results.shows.total + results.episodes.total;
    if (key === 'music') return results.music.total;
    if (key === 'person') return results.people.total;
    return GROUPS.reduce((sum, [group]) => sum + groupOf(group).total, 0);
  };

  const { groups, flat } = useMemo(() => {
    const flatList: ISearchItem[] = [];
    const list = GROUPS
      .filter(([, , groupTab]) => tab === 'all' || groupTab === tab)
      .map(([key, label, groupTab]) => {
        const group = results?.[key] || { total: 0, items: [] };
        const items = group.items.slice(0, tab === 'all' ? ALL_TAB_LIMIT : group.items.length).map((item) => {
          flatList.push(item);
          return { item, index: flatList.length - 1 };
        });
        return { key, label, groupTab, total: group.total, items };
      })
      .filter((group) => group.items.length);
    return { groups: list, flat: flatList };
  }, [results, tab]);

  const remember = (term: string) => {
    if (!term) return;
    const next = [term, ...recent.filter((row) => row.toLowerCase() !== term.toLowerCase())].slice(0, RECENT_MAX);
    setRecent(next);
    recentSave(next);
  };

  const openItem = (item: ISearchItem | undefined) => {
    if (!item) return;
    remember(query);
    setOpen(false);
    inputRef.current?.blur();
    navigate(item.href);
  };

  const openFullSearch = () => {
    if (!query) return;
    remember(query);
    setOpen(false);
    inputRef.current?.blur();
    navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const n = flat.length;
    if (event.key === 'ArrowDown' && n) {
      event.preventDefault();
      setOpen(true);
      setActive((value) => (value + 1) % n);
    } else if (event.key === 'ArrowUp' && n) {
      event.preventDefault();
      setActive((value) => (value - 1 + n) % n);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (n && open) openItem(flat[Math.min(active, n - 1)]);
      else openFullSearch();
    } else if (event.key === 'Escape') {
      setOpen(false);
      event.currentTarget.blur();
    }
  };

  const shownTotal = tabTotal(tab);
  const noResults = Boolean(query && results && !loading && tabTotal('all') === 0);

  return (
    <div
      ref={rootRef}
      className={`mn-no-drag relative min-w-0 ${compact ? 'h-9 min-w-10 max-w-[280px] flex-[0_1_280px]' : 'h-9 max-w-[260px] flex-[0_1_260px]'}`}
    >
      <div
        className={`flex h-full items-center rounded-lg border bg-surface-1 text-[13px] text-text-3 ${compact ? 'gap-2 pl-3 pr-1.5' : 'gap-2.5 pl-3 pr-2.5'} ${open ? 'border-accent' : 'border-line'}`}
      >
        <span className="shrink-0">⌕</span>
        <input
          ref={inputRef}
          value={q}
          onChange={(event) => { setQ(event.target.value); setOpen(true); setActive(0); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search everything"
          aria-label="Search everything"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-text-1 outline-none placeholder:text-text-3"
        />
        {q ? (
          <button
            type="button"
            aria-label="Clear search"
            className="px-0.5 text-sm hover:text-text-1"
            onClick={() => { setQ(''); setTab('all'); setActive(0); inputRef.current?.focus(); }}
          >
            ×
          </button>
        ) : (
          <span className="shrink-0 whitespace-nowrap rounded border border-line px-[5px] py-px font-mono text-[10px]">{shortcut}</span>
        )}
      </div>

      {open ? (
        <div
          className="mn-no-drag absolute right-0 z-30 flex flex-col overflow-hidden rounded-xl border border-line bg-surface-1 shadow-[0_24px_60px_#000000b3]"
          style={{ top: 44, width: 'min(560px, calc(100vw - 32px))', maxHeight: 'min(620px, calc(100vh - 96px))' }}
        >
          {query ? (
            <div className="flex flex-wrap gap-1 px-2.5 pt-2.5">
              {TABS.map(([key, label]) => {
                const n = tabTotal(key);
                const on = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${on ? '' : 'hover:bg-surface-2'}`}
                    style={{ background: on ? '#E8BC5A' : undefined, color: on ? '#1A1200' : (n ? '#A8A6A0' : '#4A4943') }}
                    onClick={() => { setTab(key); setActive(0); inputRef.current?.focus(); }}
                  >
                    {label}
                    <span className="font-mono text-[10px] opacity-70">{results ? n : '·'}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {!query ? (
              <>
                {recent.length ? (
                  <>
                    <div className="px-2.5 pb-1.5 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Recent searches</div>
                    <div className="flex flex-wrap gap-1.5 px-2.5 pb-3">
                      {recent.map((term) => (
                        <button
                          key={term}
                          type="button"
                          className="flex h-[30px] items-center gap-2 rounded-full border border-line px-3 text-[13px] text-text-1 hover:bg-surface-2"
                          onClick={() => { setQ(term); setTab('all'); setActive(0); inputRef.current?.focus(); }}
                        >
                          <span className="text-[11px] text-text-3">↺</span>
                          {term}
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
                <div className="px-2.5 pb-2.5 pt-1.5 text-[13px] leading-normal text-text-3">
                  Search movies, shows, episodes, music and people across every library.
                </div>
              </>
            ) : null}

            {groups.map((group) => (
              <div key={group.key}>
                <div className="flex items-center px-2.5 pb-1.5 pt-3">
                  <span className="flex-1 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">{group.label}</span>
                  {group.total > group.items.length ? (
                    <button
                      type="button"
                      className="text-xs text-accent"
                      onClick={() => {
                        if (tab === 'all') { setTab(group.groupTab); setActive(0); inputRef.current?.focus(); } else openFullSearch();
                      }}
                    >
                      See all {group.total}
                    </button>
                  ) : null}
                </div>
                {group.items.map(({ item, index }) => {
                  const parts = highlight(item.title, query);
                  return (
                    <div
                      key={`${item.kind}:${item.id}`}
                      role="option"
                      aria-selected={index === active}
                      className="flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5"
                      style={{ background: index === active ? '#1C1C21' : 'transparent' }}
                      onMouseEnter={() => setActive(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => openItem(item)}
                    >
                      <Thumb item={item} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm text-text-1">
                          {parts.pre}<span className="text-accent">{parts.hit}</span>{parts.post}
                        </div>
                        <div className="mt-[3px] truncate text-xs text-text-3">{item.meta}</div>
                      </div>
                      <span className="shrink-0 rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-text-2">{TAG[item.kind]}</span>
                    </div>
                  );
                })}
              </div>
            ))}

            {noResults ? (
              <div className="flex flex-col gap-1.5 px-4 py-10 text-center">
                <div className="text-[15px] text-text-1">No results for “{query}”</div>
                <div className="text-[13px] text-text-3">Check the spelling or try a person, album or episode name.</div>
              </div>
            ) : null}
            {query && !results && loading ? (
              <div className="px-4 py-10 text-center font-mono text-xs text-text-3">Searching…</div>
            ) : null}
          </div>

          <div className="flex items-center gap-4 border-t border-surface-2 px-3.5 py-2.5 font-mono text-[11px] text-text-3">
            <span>↑↓ navigate</span>
            <span>↵ open</span>
            <span>esc close</span>
            {query && results && shownTotal > 0 ? (
              <span className="ml-auto text-text-2">{`${shownTotal} result${shownTotal === 1 ? '' : 's'}`}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};
