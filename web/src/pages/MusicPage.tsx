import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { LibrarySkeleton } from '../components/Skeleton';
import { posterTone } from '../lib/format';
import { useMusic } from '../store/music';
import { AlbumKind, IAlbumCard } from '../types';

type Tab = 'albums' | 'artists';
type SortKey = 'title' | 'artist' | 'year' | 'added';
type TypeKey = 'all' | AlbumKind;

const SORTS: Array<[SortKey, string]> = [
  ['title', 'Title'],
  ['artist', 'Artist'],
  ['year', 'Release year'],
  ['added', 'Recently added'],
];
const TYPES: Array<[TypeKey, string]> = [
  ['all', 'All'],
  ['album', 'Albums'],
  ['single', 'Singles & EPs'],
  ['compilation', 'Compilations'],
];

const sortTitle = (title: string) => title.replace(/^[^a-z0-9]+/i, '').toLowerCase();
const artistKey = (name: string) => name.replace(/^\W+/, '').toLowerCase();
const initials = (name: string) => {
  const parts = name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2);
  return (parts.map((part) => part[0]).join('') || '♪').toUpperCase();
};

export const MusicPage = () => {
  const [params, setParams] = useSearchParams();
  const artistFilter = params.get('artist');
  const [albums, setAlbums] = useState<IAlbumCard[] | null>(null);
  const [tab, setTab] = useState<Tab>('albums');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('title');
  const [sortOpen, setSortOpen] = useState(false);
  const [type, setType] = useState<TypeKey>('all');
  const searchRef = useRef<HTMLInputElement>(null);
  const playAlbum = useMusic((s) => s.playAlbum);
  const currentAlbumId = useMusic((s) => s.ended ? undefined : s.queue[s.index]?.album.id);
  const closeSort = useCallback(() => setSortOpen(false), []);

  useEffect(() => {
    void getJson<IAlbumCard[]>('/api/albums').then(setAlbums);
  }, []);

  useEffect(() => {
    if (artistFilter) setTab('albums');
  }, [artistFilter]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '/' && document.activeElement !== searchRef.current) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const list = useMemo(() => albums || [], [albums]);
  const match = (album: IAlbumCard, skipType = false) => {
    if (!skipType && type !== 'all' && album.albumKind !== type) return false;
    if (artistFilter && album.artistName !== artistFilter) return false;
    if (q && !(album.title + ' ' + album.artistName).toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  };

  const shown = useMemo(() => {
    const rows = list.filter((album) => match(album));
    return [...rows].sort((a, b) => {
      if (sort === 'artist') return artistKey(a.artistName).localeCompare(artistKey(b.artistName)) || (a.year || 0) - (b.year || 0);
      if (sort === 'year') return (b.year || 0) - (a.year || 0);
      if (sort === 'added') return (b.createdAt || '').localeCompare(a.createdAt || '');
      return sortTitle(a.title).localeCompare(sortTitle(b.title));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, type, artistFilter, q, sort]);

  const artists = useMemo(() => {
    const grouped = new Map<string, IAlbumCard[]>();
    list.forEach((album) => {
      const name = album.artistName || 'Unknown';
      const rows = grouped.get(name) || [];
      rows.push(album);
      grouped.set(name, rows);
    });
    return [...grouped.entries()]
      .filter(([name]) => !q || name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => artistKey(a[0]).localeCompare(artistKey(b[0])))
      .map(([name, rows]) => ({
        name,
        count: rows.length,
        coverUrl: rows.find((row) => row.coverUrl)?.coverUrl || null,
      }));
  }, [list, q]);

  const typeCounts = Object.fromEntries(TYPES.map(([key]) => [
    key,
    list.filter((album) => match(album, true) && (key === 'all' || album.albumKind === key)).length,
  ])) as Record<TypeKey, number>;

  const play = async (album: IAlbumCard) => {
    const full = album.tracks?.length ? album : await getJson<IAlbumCard>(`/api/albums/${album.id}`);
    playAlbum(full, 0);
  };

  const openArtist = (name: string) => {
    setParams({ artist: name });
    setTab('albums');
    setType('all');
    setQ('');
  };

  const artistsCount = new Set(list.map((album) => album.artistName)).size;
  const sortLabel = SORTS.find((row) => row[0] === sort)?.[1] || '';

  if (!albums) {
    return (
      <PageShell>
        <LibrarySkeleton title="Music" />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="mb-7 flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="mr-auto flex items-baseline gap-3.5">
          <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">Music</h1>
          <span className="font-mono text-[13px] text-text-3">{`${list.length} releases · ${artistsCount} artists`}</span>
        </div>
        <div className="flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
          {([['albums', 'Albums'], ['artists', 'Artists']] as Array<[Tab, string]>).map(([key, label]) => {
            const on = tab === key;
            return (
              <button
                key={key}
                type="button"
                className="flex h-8 items-center rounded-md px-3.5 text-[13px] font-medium"
                style={{ background: on ? '#E8BC5A' : 'transparent', color: on ? '#1A1200' : '#A8A6A0' }}
                onClick={() => { setTab(key); setQ(''); }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="flex h-10 min-w-[180px] max-w-[280px] flex-[0_1_280px] items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-3 focus-within:border-accent">
          <span className="text-sm text-text-3">⌕</span>
          <input
            ref={searchRef}
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder={tab === 'albums' ? 'Filter albums or artists' : 'Filter artists'}
            className="min-w-0 flex-1 bg-transparent text-sm text-text-1 outline-none"
          />
          {q ? <button type="button" className="text-sm text-text-3" onClick={() => setQ('')}>×</button> : null}
        </div>
        {tab === 'albums' ? (
          <Menu open={sortOpen} onClose={closeSort}>
            <button
              type="button"
              className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-line px-3.5 text-sm hover:bg-surface-1"
              onClick={() => setSortOpen((open) => !open)}
            >
              <span className="text-text-3">Sort</span>
              <span>{sortLabel}</span>
              <span className="text-text-3">▾</span>
            </button>
            {sortOpen ? (
              <div className="absolute right-0 top-[46px] z-[6] w-[200px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                {SORTS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
                    style={{ color: key === sort ? '#F2F0EB' : '#A8A6A0' }}
                    onClick={() => { setSort(key); setSortOpen(false); }}
                  >
                    <span className="flex-1 text-left">{label}</span>
                    <span className="font-mono text-xs text-accent">{key === sort ? '✓' : ''}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </Menu>
        ) : null}
      </div>

      {tab === 'albums' ? (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-surface-2 pb-5">
            {TYPES.map(([key, label]) => {
              const on = type === key;
              return (
                <button
                  key={key}
                  type="button"
                  className="flex h-[34px] items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium"
                  style={{
                    background: on ? '#E8BC5A' : 'transparent',
                    color: on ? '#1A1200' : '#F2F0EB',
                    borderColor: on ? '#E8BC5A' : '#2E2E36',
                  }}
                  onClick={() => setType(key)}
                >
                  {label}
                  <span className="font-mono text-[11px] opacity-70">{typeCounts[key]}</span>
                </button>
              );
            })}
            <div className="ml-auto flex items-center gap-2">
              {artistFilter ? (
                <button
                  type="button"
                  className="flex h-[30px] items-center gap-2 whitespace-nowrap rounded bg-surface-3 px-2.5 text-[13px] hover:bg-line"
                  onClick={() => setParams({})}
                >
                  Artist: {artistFilter}<span className="text-text-3">×</span>
                </button>
              ) : null}
              <span className="whitespace-nowrap text-sm text-text-2">
                {shown.length === list.length ? `All ${list.length}` : `${shown.length} of ${list.length}`}
              </span>
            </div>
          </div>

          {shown.length ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-x-5 gap-y-7">
              {shown.map((album) => (
                <AlbumCard
                  key={album.id}
                  to={`/music/albums/${album.id}`}
                  title={album.title}
                  artist={album.artistName}
                  year={album.year}
                  imageUrl={album.coverUrl}
                  albumKind={album.albumKind}
                  trackCount={album.trackCount}
                  playing={currentAlbumId === album.id}
                  widthClass="w-full"
                  onPlay={() => { void play(album); }}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-line px-6 py-24 text-center">
              <div className="font-display text-[22px] font-medium">Nothing matches</div>
              <button
                type="button"
                className="flex h-10 items-center rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on"
                onClick={() => { setType('all'); setQ(''); setParams({}); }}
              >
                Clear filters
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-5 gap-y-8 pt-2">
          {artists.map((artist) => (
            <button
              key={artist.name}
              type="button"
              className="flex min-w-0 flex-col items-center gap-3 text-center"
              onClick={() => openArtist(artist.name)}
            >
              <div
                className="aspect-square w-full overflow-hidden rounded-full outline outline-1 outline-offset-[-1px] outline-white/10 transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A]"
                style={{ background: artist.coverUrl ? '#141417' : posterTone(artist.name, 0.07, 0.30) }}
              >
                {artist.coverUrl ? (
                  <img src={artist.coverUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full items-center justify-center font-display text-4xl font-bold text-white/70">
                    {initials(artist.name)}
                  </span>
                )}
              </div>
              <span className="flex min-w-0 w-full flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{artist.name}</span>
                <span className="font-mono text-[11px] text-text-3">
                  {artist.count} {artist.count === 1 ? 'release' : 'releases'}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </PageShell>
  );
};
