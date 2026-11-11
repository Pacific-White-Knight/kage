import { useEffect, useMemo, useState } from 'react';
import { getJson } from '../api';
import { AudioCard } from '../components/AudioCard';
import { PageShell, PageTitle } from '../components/PageShell';
import { Row } from '../components/Row';
import { PosterGridSkeleton } from '../components/Skeleton';
import { audioPlayCollection } from '../lib/audio-play';
import { useSpoken } from '../store/spoken';
import { IAudioCollection, IAudioLibrary } from '../types';

type Sort = 'title' | 'added' | 'played';
const SORTS: Array<{ id: Sort; label: string }> = [
  { id: 'title', label: 'Title' },
  { id: 'added', label: 'Recently added' },
  { id: 'played', label: 'Recently played' },
];

const SORT_KEY = 'mn:audio-sort';
const sortLoad = (): Sort => {
  try {
    const value = window.localStorage.getItem(SORT_KEY);
    return value === 'added' || value === 'played' ? value : 'title';
  } catch {
    return 'title';
  }
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** "The Halls of Ivy" under H, like the other libraries. */
const sortTitle = (row: IAudioCollection) => (row.groupTitle ? `${row.groupTitle} ${row.title}` : row.title).replace(/^(the|a|an)\s+/i, '');

/** Audiobooks, old-time radio and comedy (Audio libraries): continue row, then every collection. */
export const AudioPage = () => {
  const [library, setLibrary] = useState<IAudioLibrary | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>(sortLoad);
  const playingId = useSpoken((s) => (s.playing ? s.collection?.id : null));
  const savedTick = useSpoken((s) => s.savedTick);

  useEffect(() => {
    void getJson<IAudioLibrary>('/api/audio-library/collections').then(setLibrary).catch(() => setLibrary({ collections: [], continueIds: [] }));
  }, [savedTick]);

  const pickSort = (next: Sort) => {
    setSort(next);
    try { window.localStorage.setItem(SORT_KEY, next); } catch { /* ignore */ }
  };

  const shown = useMemo(() => {
    const rows = library?.collections || [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter((row) => [row.title, row.author, row.groupTitle].some((text) => text?.toLowerCase().includes(q)))
      : rows.slice();
    if (sort === 'added') filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || collator.compare(sortTitle(a), sortTitle(b)));
    else if (sort === 'played') {
      filtered.sort((a, b) => String(b.progress.lastPlayedAt || '').localeCompare(String(a.progress.lastPlayedAt || '')) || collator.compare(sortTitle(a), sortTitle(b)));
    } else filtered.sort((a, b) => collator.compare(sortTitle(a), sortTitle(b)));
    return filtered;
  }, [library, query, sort]);

  if (!library) {
    return (
      <PageShell>
        <PageTitle title="Audio" />
        <PosterGridSkeleton />
      </PageShell>
    );
  }

  const byId = new Map(library.collections.map((row) => [row.id, row]));
  const continuing = library.continueIds.map((id) => byId.get(id)).filter((row): row is IAudioCollection => Boolean(row));
  const totalHours = Math.round(library.collections.reduce((sum, row) => sum + row.duration, 0) / 3600);

  return (
    <PageShell>
      <PageTitle
        title="Audio"
        meta={library.collections.length ? `${library.collections.length} collections · ${totalHours} hours` : undefined}
      />

      {!library.collections.length ? (
        <div className="rounded-xl border border-line bg-surface-1 px-6 py-12 text-center text-sm leading-relaxed text-text-2">
          No audiobooks or radio yet. Add a folder as an <span className="text-text-1">Audio</span> library in Settings → Libraries.
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          {continuing.length && !query ? (
            <Row title="Continue listening" count={continuing.length}>
              {continuing.map((row) => (
                <AudioCard
                  key={row.id}
                  collection={row}
                  playing={playingId === row.id}
                  onPlay={() => { void audioPlayCollection(row.id); }}
                />
              ))}
            </Row>
          ) : null}

          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-[38px] min-w-[160px] max-w-[360px] flex-[1_1_220px] items-center gap-2 rounded-lg border border-line bg-surface-1 px-3">
                <span className="text-[13px] text-text-3">⌕</span>
                <input
                  className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                  value={query}
                  placeholder="Filter by title or author"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="ml-auto flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
                {SORTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="flex h-[30px] items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                    style={{ background: sort === item.id ? '#26262D' : 'transparent', color: sort === item.id ? '#F2F0EB' : '#A8A6A0' }}
                    onClick={() => pickSort(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            {shown.length ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-5 gap-y-7">
                {shown.map((row) => (
                  <AudioCard
                    key={row.id}
                    collection={row}
                    widthClass="w-full"
                    playing={playingId === row.id}
                    onPlay={() => { void audioPlayCollection(row.id); }}
                  />
                ))}
              </div>
            ) : (
              <div className="py-10 text-center text-sm text-text-3">Nothing matches this filter.</div>
            )}
          </div>
        </div>
      )}
    </PageShell>
  );
};
