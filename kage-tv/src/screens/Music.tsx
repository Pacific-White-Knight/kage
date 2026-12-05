import type { IAlbumCard, IMusicArtist, IMusicPlaylist } from '@kage/shared';
import { useCallback, useEffect, useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { plural } from '../lib/format';
import { totalLength } from '../lib/queue';
import { useFocusedKey } from '../ui/Focusable';
import { Chip, Failed, Loading, PageHead, SquareCard } from '../ui/parts';
import { gridCell } from '../ui/layout';
import { ScreenProps } from './types';

type Tab = 'albums' | 'artists' | 'playlists';
const PAGE = 120;
/** 6 columns on a 16:9 stage. */
const CARD_W = gridCell(6);

interface IPaged<T> { items: T[]; total: number; loading: boolean; error: string }

/** Pages loaded so far per tab, kept between visits (Back lands on a card far down the grid). */
const loaded: { albums?: IPaged<IAlbumCard>; artists?: IPaged<IMusicArtist>; playlists?: IPaged<IMusicPlaylist> } = {};
let lastTab: Tab = 'albums';

const fetchPage = async (tab: Tab, offset: number): Promise<{ items: unknown[]; total: number }> => {
  if (tab === 'albums') return api.albums({ offset, limit: PAGE, sort: 'added' });
  if (tab === 'artists') return api.artists({ offset, limit: PAGE });
  const lists = await api.playlists();
  return { items: lists, total: lists.length };
};

export const MusicScreen = (_props: ScreenProps<'music'>) => {
  const [tab, setTab] = useState<Tab>(lastTab);
  const [, bump] = useState(0);
  const focused = useFocusedKey();
  const page = loaded[tab] as IPaged<IAlbumCard | IMusicArtist | IMusicPlaylist> | undefined;

  const more = useCallback((which: Tab, reset = false) => {
    const cur = loaded[which] as IPaged<unknown> | undefined;
    if (!reset && cur && (cur.loading || cur.items.length >= cur.total)) return;
    const offset = reset || !cur ? 0 : cur.items.length;
    const state: IPaged<unknown> = { items: reset || !cur ? [] : cur.items, total: cur?.total ?? 0, loading: true, error: '' };
    (loaded as Record<Tab, IPaged<unknown>>)[which] = state;
    bump((n) => n + 1);
    fetchPage(which, offset).then(
      (res) => {
        (loaded as Record<Tab, IPaged<unknown>>)[which] = { items: [...state.items, ...res.items], total: res.total, loading: false, error: '' };
        bump((n) => n + 1);
      },
      (err: unknown) => {
        (loaded as Record<Tab, IPaged<unknown>>)[which] = { ...state, loading: false, error: err instanceof Error ? err.message : 'Could not load music' };
        bump((n) => n + 1);
      },
    );
  }, []);

  useEffect(() => {
    lastTab = tab;
    // First visit loads; later visits refresh only the playlists (small, and change often).
    if (!loaded[tab] || tab === 'playlists') more(tab, true);
  }, [tab, more]);

  // Load the next page when focus gets within three rows of the end.
  useEffect(() => {
    if (!page || !focused?.startsWith('mu-')) return;
    const i = page.items.findIndex((x) => `mu-${tab}-${x.id}` === focused);
    if (i >= 0 && i >= page.items.length - 18) more(tab);
  }, [focused, page, tab, more]);

  const pick = (next: Tab) => setTab(next);
  const count = page && !page.error ? (page.total || page.items.length) : null;

  let body;
  if (!page || (page.loading && !page.items.length)) body = <Loading />;
  else if (page.error && !page.items.length) body = <Failed message={page.error} retry={() => more(tab, true)} />;
  else if (!page.items.length) body = <div className="empty">{tab === 'playlists' ? 'No playlists yet. Make one in Kage on a computer or the phone app.' : `No ${tab} in your library yet.`}</div>;
  else {
    body = (
      <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, ${CARD_W}px)` }}>
        {tab === 'albums' && (page.items as IAlbumCard[]).map((a, i) => (
          <SquareCard key={a.id} k={`mu-albums-${a.id}`} auto={i === 0} width={CARD_W} title={a.title} sub={[a.artistName, a.year].filter(Boolean).join(' · ')} src={a.coverUrl} onOk={() => go('album', { id: a.id })} />
        ))}
        {tab === 'artists' && (page.items as IMusicArtist[]).map((a, i) => (
          <SquareCard key={a.id} k={`mu-artists-${a.id}`} auto={i === 0} width={CARD_W} round title={a.name} sub={plural(a.albumCount, 'release')} src={a.imageUrl} onOk={() => go('artist', { id: a.id })} />
        ))}
        {tab === 'playlists' && (page.items as IMusicPlaylist[]).map((p, i) => (
          <SquareCard key={p.id} k={`mu-playlists-${p.id}`} auto={i === 0} width={CARD_W} title={p.name} sub={[plural(p.trackCount, 'song'), p.durationSeconds ? totalLength(p.durationSeconds) : ''].filter(Boolean).join(' · ')} onOk={() => go('playlist', { id: p.id })} />
        ))}
      </div>
    );
  }

  return (
    <div className="under-nav">
      <PageHead
        right={count != null ? <span className="mono t3" style={{ fontSize: 22 }}>{plural(count, tab.slice(0, -1))}</span> : null}
      >
        <Chip k="mt-albums" on={tab === 'albums'} onOk={() => pick('albums')}>Albums</Chip>
        <Chip k="mt-artists" on={tab === 'artists'} onOk={() => pick('artists')}>Artists</Chip>
        <Chip k="mt-playlists" on={tab === 'playlists'} onOk={() => pick('playlists')}>Playlists</Chip>
      </PageHead>
      <div className="page-body" data-scroll="y" data-pad="40" style={{ position: 'relative' }}>{body}</div>
    </div>
  );
};
