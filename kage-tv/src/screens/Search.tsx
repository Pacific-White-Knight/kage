import type { ISearchItem, ISearchQuickResult } from '@media-ninja/shared';
import { useEffect, useRef, useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { useTextInput } from '../nav/input';
import { playFile } from '../lib/play';
import { useQuery } from '../lib/query';
import { SearchIcon } from '../ui/icons';
import { Keyboard } from '../ui/Keyboard';
import { useHints } from '../ui/overlays';
import { PersonCard, PosterCard, SquareCard, WideCard } from '../ui/parts';
import { ScreenProps } from './types';

/** The query survives leaving Search (opening a result and coming Back). */
let lastQuery = '';
const MAX = 40;

/** "/play/<fileId>", "/tv/<id>", "/music/albums/<id>" → the id after `prefix`. */
const hrefId = (href: string, prefix: string) => (href.startsWith(prefix) ? decodeURIComponent(href.slice(prefix.length).split(/[/?#]/)[0]) : null);

const open = (item: ISearchItem) => {
  switch (item.kind) {
    case 'movie':
      go('movie', { id: item.id });
      return;
    case 'show':
      go('show', { id: item.id });
      return;
    case 'episode': {
      const fileId = hrefId(item.href, '/play/');
      const showId = hrefId(item.href, '/tv/');
      if (fileId) {
        // meta: "Series · S1 · E2"
        const [series, season, episode] = item.meta.split(' · ');
        playFile({ fileId, itemKind: 'episode', itemId: item.id, title: series || item.title, subtitle: [season && episode ? `${season} ${episode}` : '', item.title].filter(Boolean).join(' · ') });
      } else if (showId) go('show', { id: showId });
      return;
    }
    case 'person':
      go('person', { name: item.id || item.title });
      return;
    case 'artist':
      go('artist', { id: item.id });
      return;
    case 'album':
      go('album', { id: item.id });
      return;
    case 'track': {
      const albumId = hrefId(item.href, '/music/albums/');
      if (albumId) go('album', { id: albumId });
      return;
    }
    default:
  }
};

const card = (item: ISearchItem) => {
  const k = `sr-${item.kind}-${item.id}`;
  const onOk = () => open(item);
  switch (item.kind) {
    case 'movie':
    case 'show':
      return <PosterCard key={k} k={k} width={210} title={item.title} sub={item.meta} src={item.imageUrl} onOk={onOk} />;
    case 'episode':
      return <WideCard key={k} k={k} width={340} titleSize={22} title={item.title} sub={item.meta} src={item.imageUrl} onOk={onOk} />;
    case 'person':
      return <PersonCard key={k} k={k} width={210} name={item.title} role={item.meta || 'Person'} photo={item.imageUrl} onOk={onOk} />;
    case 'artist':
      return <SquareCard key={k} k={k} width={210} round title={item.title} sub={item.meta} src={item.imageUrl} onOk={onOk} />;
    default:
      return <SquareCard key={k} k={k} width={210} title={item.title} sub={item.meta} src={item.imageUrl} onOk={onOk} />;
  }
};

const SECTIONS: Array<[keyof Omit<ISearchQuickResult, 'q'>, string]> = [['movies', 'Movies'], ['shows', 'TV shows'], ['episodes', 'Episodes'], ['people', 'People'], ['music', 'Music']];

/** Search: on-screen keyboard (or a real one) on the left, results by kind on the right. */
export const SearchScreen = (_props: ScreenProps<'search'>) => {
  const [q, setQ] = useState(lastQuery);
  const [debounced, setDebounced] = useState(lastQuery.trim());
  lastQuery = q;
  useHints([['OK', 'Type'], ['Back', 'Back']]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(q.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [q]);

  const type = (key: string) => {
    if (key === 'clear') setQ('');
    else if (key === '\b') setQ((v) => v.slice(0, -1));
    else setQ((v) => (v + key).replace(/^\s+/, '').slice(0, MAX));
  };
  useTextInput((key) => {
    if (key === '\b') {
      if (!q) return false; // Backspace on an empty query: Back
      type('\b');
      return true;
    }
    if (/^[\p{L}\p{N} ]$/u.test(key)) {
      type(key.toLowerCase());
      return true;
    }
    return false;
  });

  const result = useQuery(debounced ? `search:${debounced}` : null, () => api.searchQuick(debounced), { staleMs: 30_000 });
  // Keep the last answer on screen while the next one loads (no flicker as you type).
  const shown = useRef<ISearchQuickResult | null>(null);
  if (!debounced) shown.current = null;
  else if (result.data) shown.current = result.data;
  const data = shown.current;
  const sections = data ? SECTIONS.map(([key, title]) => ({ key, title, items: data[key].items })).filter((s) => s.items.length) : [];

  return (
    <div className="under-nav" style={{ flexDirection: 'row' }}>
      <div style={{ width: 656, flexShrink: 0, padding: '24px 0 0 96px', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ height: 84, borderRadius: 14, background: 'var(--s1)', border: '2px solid var(--line2)', display: 'flex', alignItems: 'center', gap: 16, padding: '0 24px', minWidth: 0 }}>
          <span className="t4" style={{ display: 'flex', flexShrink: 0 }}><SearchIcon size={30} /></span>
          {q ? (
            <>
              <span style={{ fontSize: 34, fontWeight: 500, whiteSpace: 'pre', overflow: 'hidden' }}>{q}</span>
              <span style={{ width: 3, height: 40, background: 'var(--gold)', flexShrink: 0 }} />
            </>
          ) : <span className="t4" style={{ fontSize: 28 }}>Movies, shows, people, music</span>}
        </div>
        <Keyboard onKey={type} />
      </div>
      <div className="page-body" data-scroll="y" data-pad="40" style={{ flex: '1 1 0', minWidth: 0 }}>
        <div style={{ padding: '24px 0 120px' }}>
          {!debounced ? (
            <div style={{ padding: '40px 48px 0', maxWidth: 820 }}>
              <h2 className="display" style={{ margin: '0 0 12px', fontSize: 44 }}>Search your library</h2>
              <p className="t3" style={{ margin: 0, fontSize: 24, lineHeight: 1.45 }}>
                Use the keyboard on the left, or type on a connected keyboard. Results include movies, shows, episodes, people and music.
              </p>
            </div>
          ) : null}
          {debounced && !data && result.error ? <div className="t3" style={{ padding: '40px 48px 0', fontSize: 28 }}>{result.error}</div> : null}
          {debounced && data && !sections.length ? <div className="t3" style={{ padding: '40px 48px 0', fontSize: 28 }}>No results for “{debounced}”</div> : null}
          {sections.map((sec) => (
            <section key={sec.key} style={{ paddingBottom: 36 }}>
              <h2 className="display" style={{ margin: '0 48px 14px', fontSize: 30 }}>{sec.title}</h2>
              <div data-scroll="x" data-pad="48" style={{ overflow: 'hidden' }}>
                <div style={{ display: 'flex', gap: 10, padding: '0 38px', width: 'max-content', alignItems: 'flex-start' }}>
                  {sec.items.map(card)}
                </div>
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
