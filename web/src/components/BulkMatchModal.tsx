import { useEffect, useMemo, useRef, useState } from 'react';
import { getJson, postJson } from '../api';
import { posterTone } from '../lib/format';
import { IMediaFile } from '../types';
import { BusyLabel } from './BusyLabel';

export type BulkMatchKind = 'movie' | 'tv' | 'music';

interface IHit {
  id: number | string;
  title: string;
  year?: number | null;
  artist?: string;
  overview?: string;
  posterPath?: string | null;
}

interface IEpisodeSlot {
  season: string;
  episode: string;
}

type RowState = { status: 'ok' } | { status: 'error'; message: string };

const KINDS: Array<{ id: BulkMatchKind; label: string }> = [
  { id: 'tv', label: 'TV' },
  { id: 'movie', label: 'Movie' },
  { id: 'music', label: 'Music' },
];

const MATCH_CONCURRENCY = 3;

const posterUrl = (path?: string | null) => {
  if (!path) return null;
  return path.startsWith('http') ? path : `https://image.tmdb.org/t/p/w92${path}`;
};

const slotsFromHints = (files: IMediaFile[]): Record<string, IEpisodeSlot> => Object.fromEntries(files.map((file) => [
  file.id,
  {
    season: file.matchHint?.season != null ? String(file.matchHint.season) : '',
    episode: file.matchHint?.episode != null ? String(file.matchHint.episode) : '',
  },
]));

/** A typed number at or above `min`; an empty field is missing, never 0. */
const intAtLeast = (value: string, min: number) => {
  if (!value.trim()) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= min ? n : null;
};
const seasonNum = (value: string) => intAtLeast(value, 0);
const episodeNum = (value: string) => intAtLeast(value, 1);

/**
 * Match several unmatched files to one title: pick the show (or movie / release) once, check the
 * season and episode each file was read as, then match them all.
 */
export const BulkMatchModal = ({
  files,
  initialKind,
  initialQuery,
  onClose,
  onMatched,
}: {
  files: IMediaFile[];
  initialKind: BulkMatchKind;
  initialQuery: string;
  onClose: () => void;
  /** Called after each run with the files that matched (they leave the Unmatched list). */
  onMatched: (fileIds: string[], label: string) => void;
}) => {
  const [q, setQ] = useState(initialQuery);
  const [kind, setKind] = useState<BulkMatchKind>(initialKind);
  const [hits, setHits] = useState<IHit[] | null>(null);
  const [searchError, setSearchError] = useState('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [slots, setSlots] = useState<Record<string, IEpisodeSlot>>(() => slotsFromHints(files));
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setHits([]);
      return undefined;
    }
    const mine = seq.current + 1;
    seq.current = mine;
    const timer = setTimeout(() => {
      setHits(null);
      setSearchError('');
      void getJson<IHit[]>(`/api/metadata/search?type=${kind}&q=${encodeURIComponent(term)}`)
        .then((data) => { if (seq.current === mine) setHits(data); })
        .catch((err) => {
          if (seq.current !== mine) return;
          setHits([]);
          setSearchError(err instanceof Error ? err.message : 'Search failed');
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [q, kind]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const picked = hits?.find((hit) => String(hit.id) === pickedId) || null;
  const pending = files.filter((file) => rows[file.id]?.status !== 'ok');
  const source = kind === 'music' ? 'MusicBrainz' : 'TMDB';

  /** "S1E5" keys used by more than one pending file: both would land on the same episode. */
  const clashes = useMemo(() => {
    if (kind !== 'tv') return new Set<string>();
    const seen = new Map<string, number>();
    for (const file of pending) {
      const slot = slots[file.id];
      if (!slot?.season || !slot.episode) continue;
      const key = `${Number(slot.season)}:${Number(slot.episode)}`;
      seen.set(key, (seen.get(key) || 0) + 1);
    }
    return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key));
  }, [kind, pending, slots]);

  const slotKey = (id: string) => {
    const slot = slots[id];
    return slot ? `${Number(slot.season)}:${Number(slot.episode)}` : '';
  };

  const setSlot = (id: string, patch: Partial<IEpisodeSlot>) => {
    setSlots((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    setError('');
  };

  const pickKind = (next: BulkMatchKind) => {
    if (next === kind) return;
    setKind(next);
    setPickedId(null);
  };

  const matchOne = async (file: IMediaFile, hit: IHit) => {
    if (kind === 'movie') {
      await postJson(`/api/files/${file.id}/match`, { type: 'movie', tmdbId: Number(hit.id) });
    } else if (kind === 'tv') {
      const slot = slots[file.id];
      await postJson(`/api/files/${file.id}/match`, {
        type: 'episode',
        tmdbId: Number(hit.id),
        season: seasonNum(slot.season),
        episode: episodeNum(slot.episode),
      });
    } else {
      await postJson(`/api/files/${file.id}/match`, {
        type: 'track',
        releaseId: String(hit.id),
        title: file.matchHint?.title || file.basename.replace(/\.[^.]+$/, ''),
      });
    }
  };

  const apply = async () => {
    if (!picked) {
      setError(`Pick the right ${kind === 'tv' ? 'show' : kind === 'movie' ? 'movie' : 'release'} above first.`);
      return;
    }
    if (!pending.length) {
      onClose();
      return;
    }
    if (kind === 'tv') {
      const missing = pending.filter((file) => seasonNum(slots[file.id]?.season ?? '') == null || episodeNum(slots[file.id]?.episode ?? '') == null);
      if (missing.length) {
        setError(`Fill in the season and episode (1 or higher) for ${missing.length === 1 ? '1 file' : `${missing.length} files`}.`);
        return;
      }
    }
    setError('');
    setSaving(true);
    setProgress(0);
    const queue = [...pending];
    const okIds: string[] = [];
    const next: Record<string, RowState> = {};
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        try {
          await matchOne(file, picked);
          next[file.id] = { status: 'ok' };
          okIds.push(file.id);
        } catch (err) {
          next[file.id] = { status: 'error', message: err instanceof Error ? err.message : 'Match failed' };
        }
        setProgress((count) => count + 1);
      }
    };
    await Promise.all(Array.from({ length: Math.min(MATCH_CONCURRENCY, queue.length) }, worker));
    setRows((prev) => ({ ...prev, ...next }));
    setSaving(false);
    const label = `${picked.title}${picked.year ? ` (${picked.year})` : ''}`;
    if (okIds.length) onMatched(okIds, label);
    const failed = pending.length - okIds.length;
    if (!failed) {
      onClose();
      return;
    }
    setError(`${failed} of ${pending.length} ${pending.length === 1 ? 'file' : 'files'} didn't match. Fix them and try again.`);
  };

  const countLabel = hits === null
    ? `Searching ${source}…`
    : searchError || `${hits.length} ${hits.length === 1 ? 'result' : 'results'} on ${source}`;
  const canApply = Boolean(picked) && !saving && pending.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6 sm:px-6 sm:py-8">
      <div className="absolute inset-0" onClick={() => { if (!saving) onClose(); }} />
      <div role="dialog" aria-label="Match files" className="relative flex max-h-full w-[min(720px,100%)] flex-col overflow-hidden rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]">
        <div className="flex items-start gap-4 px-5 pt-6 sm:px-7">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 font-display text-[26px] font-bold tracking-[-0.01em]">
              Match {files.length} {files.length === 1 ? 'file' : 'files'}
            </h2>
            <div className="mt-1.5 text-sm text-text-2">
              {kind === 'tv'
                ? 'Pick the show once. Each file is matched to the season and episode listed below it.'
                : `Pick the right ${kind === 'movie' ? 'movie' : 'release'} once and every selected file is matched to it.`}
            </div>
          </div>
          <button type="button" title="Close (Esc)" disabled={saving} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-text-2 hover:bg-surface-3 hover:text-text-1" onClick={onClose}>×</button>
        </div>

        <div className="flex flex-wrap gap-2 px-5 pt-4 sm:px-7">
          <label className="flex h-11 min-w-[220px] flex-1 items-center gap-2.5 rounded-lg border border-line bg-bg px-3.5 focus-within:border-accent">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#85837D" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input
              value={q}
              onChange={(event) => setQ(event.target.value)}
              autoFocus
              aria-label={`Search ${source}`}
              placeholder={kind === 'music' ? 'Album or artist' : 'Title'}
              className="min-w-0 flex-1 border-0 bg-transparent text-sm text-text-1 outline-none"
            />
          </label>
          <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
            {KINDS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="flex h-9 items-center whitespace-nowrap rounded-md px-3.5 text-[13px] font-medium"
                style={{ background: kind === item.id ? '#26262D' : 'transparent', color: kind === item.id ? '#F2F0EB' : '#85837D' }}
                onClick={() => pickKind(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="px-5 pt-3 text-xs sm:px-7" style={{ color: searchError ? '#FF6369' : '#85837D' }}>{countLabel}</div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex flex-col gap-0.5 px-3 pb-2 pt-2 sm:px-5">
            {(hits || []).map((hit) => {
              const on = String(hit.id) === pickedId;
              const poster = posterUrl(hit.posterPath);
              return (
                <button
                  key={String(hit.id)}
                  type="button"
                  className="flex items-center gap-3.5 rounded-[10px] px-2 py-2.5 text-left hover:bg-surface-2"
                  style={{ background: on ? '#E8BC5A14' : undefined, boxShadow: `inset 0 0 0 1px ${on ? '#E8BC5A66' : 'transparent'}` }}
                  onClick={() => { setPickedId(String(hit.id)); setError(''); }}
                >
                  <div
                    className="aspect-[2/3] w-11 shrink-0 rounded bg-cover bg-center outline outline-1 -outline-offset-1 outline-white/10"
                    style={{ backgroundImage: poster ? `url(${poster})` : posterTone(hit.title) }}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[15px] font-medium">{hit.title}</span>
                      {hit.year ? <span className="shrink-0 font-mono text-xs text-text-3">{hit.year}</span> : null}
                    </div>
                    <span className="truncate text-[13px] text-text-2">{hit.artist || hit.overview || `No overview on ${source}`}</span>
                  </div>
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px]" style={{ borderColor: on ? '#E8BC5A' : '#4A4943' }}>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: on ? '#E8BC5A' : 'transparent' }} />
                  </span>
                </button>
              );
            })}
            {hits && !hits.length && !searchError ? (
              <div className="px-4 py-8 text-center text-sm text-text-3">No titles found. Try a shorter name or another type.</div>
            ) : null}
          </div>

          <div className="mx-5 mb-4 mt-2 rounded-[10px] border border-surface-2 bg-bg sm:mx-7">
            <div className="flex items-center gap-3 border-b border-surface-2 px-3.5 py-2.5 font-mono text-[10px] uppercase tracking-[0.08em] text-text-3">
              <span className="flex-1">Files</span>
              {kind === 'tv' ? <span className="w-[132px] text-right">Season · Episode</span> : null}
            </div>
            {files.map((file, index) => {
              const state = rows[file.id];
              const done = state?.status === 'ok';
              const clash = kind === 'tv' && !done && clashes.has(slotKey(file.id));
              const slot = slots[file.id];
              const seasonBad = kind === 'tv' && !done && seasonNum(slot?.season ?? '') == null;
              const episodeBad = kind === 'tv' && !done && episodeNum(slot?.episode ?? '') == null;
              return (
                <div
                  key={file.id}
                  className="flex items-center gap-3 px-3.5 py-2"
                  style={{ borderTop: index === 0 ? '0' : '1px solid #1F1F25', opacity: done ? 0.55 : 1 }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px]" title={file.path}>{file.basename}</div>
                    {state?.status === 'error' ? (
                      <div className="mt-0.5 truncate text-xs text-danger" title={state.message}>{state.message}</div>
                    ) : clash ? (
                      <div className="mt-0.5 text-xs" style={{ color: '#E8BC5A' }}>Another file has the same episode</div>
                    ) : null}
                  </div>
                  {done ? <span className="text-sm text-success">✓</span> : null}
                  {kind === 'tv' && !done ? (
                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-text-3">
                      <label className="flex items-center gap-1">
                        S
                        <input
                          type="number"
                          min={0}
                          aria-label={`Season for ${file.basename}`}
                          className="h-[30px] w-12 rounded-md border bg-surface-1 px-1.5 text-text-1"
                          style={{ borderColor: seasonBad ? '#FF6369' : clash ? '#E8BC5A' : '#2E2E36' }}
                          value={slot?.season ?? ''}
                          disabled={saving}
                          onChange={(event) => setSlot(file.id, { season: event.target.value })}
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        E
                        <input
                          type="number"
                          min={0}
                          aria-label={`Episode for ${file.basename}`}
                          className="h-[30px] w-12 rounded-md border bg-surface-1 px-1.5 text-text-1"
                          style={{ borderColor: episodeBad ? '#FF6369' : clash ? '#E8BC5A' : '#2E2E36' }}
                          value={slot?.episode ?? ''}
                          disabled={saving}
                          onChange={(event) => setSlot(file.id, { episode: event.target.value })}
                        />
                      </label>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4 sm:px-7">
          {saving ? (
            <span className="mr-auto text-[13px] text-text-2">Matching {progress} of {pending.length}…</span>
          ) : error ? (
            <span className="mr-auto text-[13px] text-danger">{error}</span>
          ) : picked ? (
            <span className="mr-auto min-w-0 truncate text-[13px] text-text-2">→ {picked.title}{picked.year ? ` (${picked.year})` : ''}</span>
          ) : null}
          <button type="button" className="flex h-11 items-center rounded-lg bg-surface-2 px-[18px] text-sm font-medium hover:bg-surface-3" onClick={onClose} disabled={saving}>Cancel</button>
          <button
            type="button"
            className="flex h-11 items-center whitespace-nowrap rounded-lg px-[18px] text-sm font-semibold"
            style={{ background: canApply ? '#E8BC5A' : '#26262D', color: canApply ? '#1A1200' : '#85837D' }}
            onClick={() => { if (!saving) void apply(); }}
          >
            <BusyLabel busy={saving} label={`Match ${pending.length} ${pending.length === 1 ? 'file' : 'files'}`} busyLabel="Matching…" />
          </button>
        </div>
      </div>
    </div>
  );
};
