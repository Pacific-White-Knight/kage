import { KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getJson, postJson } from '../api';
import { posterTone } from '../lib/format';
import { IMediaFile, IScanProgress } from '../types';
import { artSized } from '../lib/art';
import { BulkMatchModal } from './BulkMatchModal';

type MatchKind = 'movie' | 'tv' | 'music';
type Filter = 'all' | MatchKind;

interface IHit {
  id: number | string;
  title: string;
  year?: number | null;
  artist?: string;
  overview?: string;
  posterPath?: string | null;
  mediaType?: string;
}

interface IPanel {
  query: string;
  type: MatchKind;
  hits: IHit[];
  searching: boolean;
  error: string;
  season: number;
  episode: number;
  year: number | null;
}

const TYPE_META: Record<MatchKind, { label: string; short: string; tint: string; ink: string }> = {
  movie: { label: 'Movies', short: 'MOV', tint: '#E8BC5A26', ink: '#E8BC5A' },
  tv: { label: 'TV', short: 'TV', tint: '#6E9BD626', ink: '#8FB3E3' },
  music: { label: 'Music', short: 'MUS', tint: '#3DD68C22', ink: '#3DD68C' },
};

const IGNORED_KEY = 'mn:ignored-files';
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV' },
  { id: 'music', label: 'Music' },
];

const ignoredRead = (): Set<string> => {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORED_KEY) || '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
};

const ignoredWrite = (ids: Set<string>) => {
  localStorage.setItem(IGNORED_KEY, JSON.stringify([...ids]));
};

const kindFromSearch = (search: string): Filter => {
  const kind = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('kind');
  if (kind === 'movie' || kind === 'tv' || kind === 'music') return kind;
  return 'all';
};

const fileType = (file: IMediaFile): MatchKind => file.matchHint?.type || (file.libraryKind === 'tv' || file.libraryKind === 'music' ? file.libraryKind : 'movie');

const parsedQuery = (file: IMediaFile) => {
  const hint = file.matchHint;
  if (!hint?.title) return file.basename.replace(/\.[^.]+$/, '');
  if (hint.type === 'tv' && hint.season != null && hint.episode != null) {
    return `${hint.title} · S${hint.season} E${hint.episode}`;
  }
  return hint.year ? `${hint.title} ${hint.year}` : hint.title;
};

const searchQuery = (file: IMediaFile) => {
  const hint = file.matchHint;
  if (!hint?.title) return file.basename.replace(/\.[^.]+$/, '');
  return hint.title;
};

const techLabel = (file: IMediaFile) => {
  const type = fileType(file);
  if (type === 'music' || (!file.width && (file.audioCodecs || []).length)) {
    return (file.audioCodecs[0] || 'audio').toUpperCase();
  }
  const hdr = file.hdrKind && file.hdrKind !== 'none' ? file.hdrKind.replace('_', ' ').toUpperCase() : '';
  return [file.width && file.height ? `${file.width}×${file.height}` : null, file.videoCodec, hdr || null].filter(Boolean).join(' · ') || 'file';
};

const genericName = (file: IMediaFile) => {
  const stem = file.basename.replace(/\.[^.]+$/, '');
  const title = file.matchHint?.title || stem;
  return /^(track\s*\d+|untitled|unknown|home[_ ]movies)/i.test(title) || /^track\d+$/i.test(stem.replace(/[\s_-]/g, ''));
};

const reasonFor = (file: IMediaFile, tmdbConfigured: boolean) => {
  const type = fileType(file);
  if (file.matchHint?.generic) return { text: 'Generic file name, match by hand', color: '#A8A6A0' };
  if (type === 'music' && genericName(file)) return { text: 'Missing tags', color: '#A8A6A0' };
  if (type !== 'music' && !tmdbConfigured) return { text: 'Scanned before TMDB key', color: '#A8A6A0' };
  if (genericName(file)) return { text: 'No results', color: '#FF6369' };
  return { text: 'Needs a match', color: '#E8BC5A' };
};

const posterSrc = (hit: IHit) => {
  const path = hit.posterPath;
  if (!path) return null;
  if (path.startsWith('http')) return path;
  return `https://image.tmdb.org/t/p/w92${path}`;
};

const Check = ({ on, onToggle }: { on: boolean; onToggle: () => void }) => (
  <button
    type="button"
    aria-pressed={on}
    className="flex h-[18px] w-[18px] items-center justify-center rounded text-[11px] text-accent-on"
    style={{ border: `1.5px solid ${on ? '#E8BC5A' : '#4A4943'}`, background: on ? '#E8BC5A' : 'transparent' }}
    onClick={onToggle}
  >
    {on ? '✓' : ''}
  </button>
);

export const UnmatchedSection = ({
  running,
  progress,
  tmdbConfigured,
  onMatchJob,
  onChanged,
}: {
  running: boolean;
  progress: IScanProgress | null;
  tmdbConfigured: boolean;
  onMatchJob: (body: { kind?: MatchKind; fileIds?: string[] }) => void;
  onChanged: () => void;
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const [files, setFiles] = useState<IMediaFile[]>([]);
  const [filter, setFilter] = useState<Filter>(() => kindFromSearch(location.search));
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [panels, setPanels] = useState<Record<string, IPanel>>({});
  const [toast, setToast] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const toastTimer = useRef<number>(0);
  const wasRunning = useRef(false);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2600);
  }, []);

  const load = useCallback(() => {
    void getJson<IMediaFile[]>('/api/unmatched').then((rows) => {
      const ignored = ignoredRead();
      setFiles(rows.filter((file) => !ignored.has(file.id)));
    });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    setFilter(kindFromSearch(location.search));
  }, [location.search]);

  useEffect(() => {
    if (progress?.running) wasRunning.current = true;
    else if (wasRunning.current) {
      wasRunning.current = false;
      load();
      if (progress?.message) flash(progress.message);
      onChanged();
    }
  }, [progress?.running, progress?.message, load, onChanged, flash]);

  const pickFilter = (next: Filter) => {
    setFilter(next);
    setSelected([]);
    const search = next === 'all' ? '' : `?kind=${next}`;
    navigate({ pathname: '/settings', hash: 'unmatched', search }, { replace: true });
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((file) => {
      if (filter !== 'all' && fileType(file) !== filter) return false;
      if (q && !file.basename.toLowerCase().includes(q) && !file.folder.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, filter, query]);

  const allSelected = visible.length > 0 && visible.every((file) => selected.includes(file.id));

  const toggleSel = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleAll = () => {
    setSelected(allSelected ? [] : visible.map((file) => file.id));
  };

  const ignoreIds = (ids: string[]) => {
    const ignored = ignoredRead();
    ids.forEach((id) => ignored.add(id));
    ignoredWrite(ignored);
    setFiles((prev) => prev.filter((file) => !ids.includes(file.id)));
    setSelected((prev) => prev.filter((id) => !ids.includes(id)));
    if (openId && ids.includes(openId)) setOpenId(null);
    flash(ids.length === 1 ? `Ignored ${files.find((file) => file.id === ids[0])?.basename || 'file'}` : `Ignored ${ids.length} files`);
  };

  const openPanel = (file: IMediaFile) => {
    if (openId === file.id) {
      setOpenId(null);
      return;
    }
    const type = fileType(file);
    const next: IPanel = panels[file.id] || {
      query: searchQuery(file),
      type,
      hits: [],
      searching: false,
      error: '',
      season: file.matchHint?.season || 1,
      episode: file.matchHint?.episode || 1,
      year: file.matchHint?.year ?? null,
    };
    setPanels((prev) => ({ ...prev, [file.id]: next }));
    setOpenId(file.id);
    void searchPanel(file.id, next);
  };

  const patchPanel = (id: string, patch: Partial<IPanel>) => {
    setPanels((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const searchPanel = async (id: string, panel: IPanel) => {
    patchPanel(id, { searching: true, error: '' });
    try {
      const year = panel.year ? `&year=${panel.year}` : '';
      const data = await getJson<IHit[]>(`/api/metadata/search?type=${panel.type}&q=${encodeURIComponent(panel.query.trim())}${year}`);
      patchPanel(id, { hits: data, searching: false, error: data.length ? '' : 'No results' });
    } catch (err) {
      patchPanel(id, { hits: [], searching: false, error: err instanceof Error ? err.message : 'Search failed' });
    }
  };

  const setPanelType = (file: IMediaFile, type: MatchKind) => {
    const prev = panels[file.id];
    if (!prev) return;
    const next = { ...prev, type };
    setPanels((current) => ({ ...current, [file.id]: next }));
    void searchPanel(file.id, next);
  };

  const onQueryKey = (file: IMediaFile, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    const panel = panels[file.id];
    if (panel) void searchPanel(file.id, panel);
  };

  const pickHit = async (file: IMediaFile, hit: IHit) => {
    const panel = panels[file.id];
    const type = panel?.type || fileType(file);
    try {
      if (type === 'movie') {
        await postJson(`/api/files/${file.id}/match`, { type: 'movie', tmdbId: Number(hit.id) });
      } else if (type === 'tv') {
        await postJson(`/api/files/${file.id}/match`, {
          type: 'episode',
          tmdbId: Number(hit.id),
          season: panel?.season || 1,
          episode: panel?.episode || 1,
        });
      } else {
        await postJson(`/api/files/${file.id}/match`, {
          type: 'track',
          releaseId: String(hit.id),
          title: file.matchHint?.title || file.basename,
        });
      }
      setFiles((prev) => prev.filter((row) => row.id !== file.id));
      setSelected((prev) => prev.filter((id) => id !== file.id));
      setOpenId((current) => (current === file.id ? null : current));
      flash(`Matched to ${hit.title}${hit.year ? ` (${hit.year})` : ''}`);
      onChanged();
    } catch (err) {
      patchPanel(file.id, { error: err instanceof Error ? err.message : 'Match failed' });
    }
  };

  const autoMatch = (ids: string[]) => {
    if (!ids.length || running) return;
    onMatchJob(ids.length === files.length && filter === 'all' ? {} : { fileIds: ids });
    setSelected([]);
  };

  const selectedFiles = useMemo(
    () => files
      .filter((file) => selected.includes(file.id))
      .sort((a, b) => a.basename.localeCompare(b.basename, undefined, { numeric: true })),
    [files, selected],
  );

  const bulkMatched = (ids: string[], label: string) => {
    setFiles((prev) => prev.filter((file) => !ids.includes(file.id)));
    setSelected((prev) => prev.filter((id) => !ids.includes(id)));
    setOpenId((current) => (current && ids.includes(current) ? null : current));
    flash(`Matched ${ids.length} ${ids.length === 1 ? 'file' : 'files'} to ${label}`);
    onChanged();
  };

  const countFor = (id: Filter) => (id === 'all' ? files.length : files.filter((file) => fileType(file) === id).length);
  const summary = files.length
    ? `${files.length} file${files.length === 1 ? '' : 's'} need a match. Pick the right title, or ignore files that aren’t media.`
    : 'Nothing left to match.';

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Unmatched files</h2>
          <p className="text-[14px] text-text-2">{summary}</p>
          {running && progress?.message ? (
            <p className="mt-2 font-mono text-xs text-text-3">{progress.percent}% · {progress.message}</p>
          ) : null}
        </div>
        <button
          type="button"
          disabled={running || !files.length}
          className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
          onClick={() => autoMatch(files.map((file) => file.id))}
        >
          ↻ Auto-match all
        </button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
          {FILTERS.map((item) => {
            const on = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                style={{ background: on ? '#26262D' : 'transparent', color: on ? '#F2F0EB' : '#A8A6A0' }}
                onClick={() => pickFilter(item.id)}
              >
                {item.label}
                <span className="font-mono text-[11px] text-text-3">{countFor(item.id)}</span>
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex h-[38px] min-w-[160px] flex-[0_1_280px] items-center gap-2 rounded-lg border border-line bg-surface-1 px-3">
          <span className="text-[13px] text-text-3">⌕</span>
          <input
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            value={query}
            placeholder="Filter by file name"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <div className="rounded-xl border border-line bg-surface-1">
        <div className="grid grid-cols-[20px_44px_minmax(0,1fr)_auto] items-center gap-3.5 border-b border-line px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-text-3">
          <Check on={allSelected} onToggle={toggleAll} />
          <span>Type</span>
          <span>File</span>
          <span />
        </div>

        {visible.map((file, index) => {
          const type = panels[file.id]?.type || fileType(file);
          const meta = TYPE_META[type];
          const reason = reasonFor(file, tmdbConfigured);
          const on = selected.includes(file.id);
          const open = openId === file.id;
          const panel = panels[file.id];
          const source = type === 'music' ? 'MusicBrainz' : 'TMDB';
          return (
            <div key={file.id} style={{ borderTop: index === 0 ? '0' : '1px solid #2E2E36', background: open ? '#18181C' : 'transparent' }}>
              <div className="grid grid-cols-[20px_44px_minmax(0,1fr)_auto] items-center gap-3.5 px-4 py-3">
                <Check on={on} onToggle={() => toggleSel(file.id)} />
                <span
                  className="justify-self-start rounded px-[7px] py-[3px] font-mono text-[10px] font-medium tracking-wide"
                  style={{ background: meta.tint, color: meta.ink }}
                >
                  {meta.short}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium leading-[normal]" title={file.basename}>{file.basename}</div>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex items-center gap-1.5 whitespace-nowrap text-[12px] leading-[normal]" style={{ color: reason.color }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: reason.color }} />
                      {reason.text}
                    </span>
                    <span className="min-w-0 flex-[1_1_160px] truncate font-mono text-[11px] text-text-3" title={file.folder}>
                      {file.folder} · {techLabel(file)}
                    </span>
                  </div>
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    className="flex h-8 items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                    style={{ background: open ? 'transparent' : '#26262D', color: '#F2F0EB', border: `1px solid ${open ? '#2E2E36' : '#26262D'}` }}
                    onClick={() => openPanel(file)}
                  >
                    {open ? 'Close' : 'Find match'}
                  </button>
                  <button
                    type="button"
                    title="Ignore this file"
                    className="flex h-8 w-8 items-center justify-center rounded-md text-sm text-text-3 hover:bg-surface-2 hover:text-text-1"
                    onClick={() => ignoreIds([file.id])}
                  >
                    ⊘
                  </button>
                </div>
              </div>

              {open && panel ? (
                <div className="flex flex-col gap-3 px-4 pb-5 pl-[50px] pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex h-[38px] min-w-0 flex-[1_1_260px] items-center gap-2 rounded-lg border border-line bg-bg px-3">
                      <span className="text-[13px] text-text-3">⌕</span>
                      <input
                        className="min-w-0 flex-1 truncate bg-transparent text-sm outline-none"
                        value={panel.query}
                        placeholder={parsedQuery(file)}
                        title={parsedQuery(file)}
                        onChange={(event) => patchPanel(file.id, { query: event.target.value })}
                        onKeyDown={(event) => onQueryKey(file, event)}
                      />
                    </div>
                    <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
                      {(Object.keys(TYPE_META) as MatchKind[]).map((kind) => {
                        const onType = panel.type === kind;
                        return (
                          <button
                            key={kind}
                            type="button"
                            className="flex h-[30px] items-center whitespace-nowrap rounded-md px-2.5 text-xs font-medium"
                            style={{ background: onType ? '#26262D' : 'transparent', color: onType ? '#F2F0EB' : '#A8A6A0' }}
                            onClick={() => setPanelType(file, kind)}
                          >
                            {TYPE_META[kind].label}
                          </button>
                        );
                      })}
                    </div>
                    {panel.type === 'tv' ? (
                      <div className="flex items-center gap-1.5 font-mono text-xs text-text-3">
                        <label className="flex items-center gap-1">
                          S
                          <input
                            type="number"
                            min={1}
                            className="h-[30px] w-12 rounded-md border border-line bg-bg px-1.5 text-text-1"
                            value={panel.season}
                            onChange={(event) => patchPanel(file.id, { season: Number(event.target.value) || 1 })}
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          E
                          <input
                            type="number"
                            min={1}
                            className="h-[30px] w-12 rounded-md border border-line bg-bg px-1.5 text-text-1"
                            value={panel.episode}
                            onChange={(event) => patchPanel(file.id, { episode: Number(event.target.value) || 1 })}
                          />
                        </label>
                      </div>
                    ) : null}
                  </div>

                  {panel.searching ? (
                    <div className="rounded-lg border border-dashed border-line px-4 py-4 text-[13px] text-text-2">Searching {source}…</div>
                  ) : panel.hits.length ? (
                    <div className="flex flex-col gap-1.5">
                      {panel.hits.map((hit, hitIndex) => {
                        const src = posterSrc(hit);
                        const note = hit.artist || hit.overview || (type === 'tv' && file.matchHint?.season != null
                          ? `Season ${file.matchHint.season} · Episode ${file.matchHint.episode}`
                          : source);
                        return (
                          <div
                            key={String(hit.id)}
                            className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-lg border border-surface-2 bg-bg p-2 hover:border-line"
                          >
                            {src ? (
                              <img src={artSized(src, 48)} alt="" loading="lazy" className="art-edge h-[60px] w-10 rounded object-cover" />
                            ) : (
                              <div className="art-edge h-[60px] w-10 rounded" style={{ background: posterTone(hit.title) }} />
                            )}
                            <div className="min-w-0">
                              <div className="text-[14px] font-medium leading-[normal]">
                                {hit.title}{' '}
                                {hit.year ? <span className="font-mono text-[12px] font-normal text-text-3">{hit.year}</span> : null}
                              </div>
                              <div className="mt-[3px] truncate text-[12px] leading-[normal] text-text-3">{note}</div>
                            </div>
                            <button
                              type="button"
                              className="flex h-8 items-center whitespace-nowrap rounded-md px-3.5 text-[13px] font-semibold"
                              style={{ background: hitIndex === 0 ? '#E8BC5A' : '#26262D', color: hitIndex === 0 ? '#1A1200' : '#F2F0EB' }}
                              onClick={() => { void pickHit(file, hit); }}
                            >
                              Use this
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line p-4 text-[13px] text-text-2">
                      <span className="min-w-[200px] flex-1">
                        {panel.error && panel.error !== 'No results'
                          ? panel.error
                          : `No results on ${source}. Try changing the type, or ignore the file so it stops appearing here.`}
                      </span>
                      <button
                        type="button"
                        className="flex h-8 items-center whitespace-nowrap rounded-md border border-line px-3 text-[13px] font-medium hover:bg-surface-2"
                        onClick={() => ignoreIds([file.id])}
                      >
                        Ignore file
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}

        {!visible.length ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#3DD68C22] text-lg text-success">✓</div>
            <div className="font-display text-xl font-medium">{files.length ? 'No files to show' : 'Everything is matched'}</div>
            <div className="text-sm text-text-2">
              {files.length ? 'Try another type or clear the file name filter.' : 'New unmatched files show up here after a scan.'}
            </div>
          </div>
        ) : null}
      </div>

      {selected.length ? (
        <div className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-line bg-surface-2 py-2 pl-[18px] pr-2 shadow-[0_16px_48px_#000000b3]">
          <span className="mr-2 whitespace-nowrap text-sm font-medium">{selected.length} selected</span>
          <button
            type="button"
            disabled={running}
            className="flex h-9 items-center whitespace-nowrap rounded-lg bg-accent px-3.5 text-[13px] font-semibold text-accent-on disabled:opacity-50"
            onClick={() => autoMatch(selected)}
          >
            Auto-match
          </button>
          <button
            type="button"
            className="flex h-9 items-center whitespace-nowrap rounded-lg bg-surface-3 px-3.5 text-[13px] font-medium hover:bg-line"
            onClick={() => setBulkOpen(true)}
          >
            Match manually
          </button>
          <button
            type="button"
            className="flex h-9 items-center whitespace-nowrap rounded-lg px-3.5 text-[13px] font-medium hover:bg-surface-3"
            onClick={() => ignoreIds(selected)}
          >
            Ignore
          </button>
          <button
            type="button"
            className="flex h-9 items-center whitespace-nowrap rounded-lg px-3 text-[13px] text-text-2 hover:bg-surface-3 hover:text-text-1"
            onClick={() => setSelected([])}
          >
            Clear
          </button>
        </div>
      ) : null}

      {bulkOpen && selectedFiles.length ? (
        <BulkMatchModal
          files={selectedFiles}
          initialKind={fileType(selectedFiles[0])}
          initialQuery={searchQuery(selectedFiles[0])}
          onClose={() => setBulkOpen(false)}
          onMatched={bulkMatched}
        />
      ) : null}

      {toast ? (
        <div className="fixed bottom-6 left-6 z-40 flex items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
          <span className="text-success">✓</span>
          {toast}
        </div>
      ) : null}
    </section>
  );
};
