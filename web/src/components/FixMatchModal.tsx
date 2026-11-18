import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { getJson, postJson } from '../api';
import { posterTone } from '../lib/format';
import { BusyLabel } from './BusyLabel';

type MatchKind = 'movie' | 'tv';

interface IHit {
  id: number;
  title: string;
  year?: number | null;
  overview?: string;
  posterPath?: string | null;
}

/** Where the title lives after a fix (a merge or a movie ↔ TV switch can move it). */
export interface IRematchResult {
  kind: 'movie' | 'series';
  id: string;
  title: string;
  year: number | null;
}

export const tmdbPoster = (posterPath?: string | null) => (posterPath ? `https://image.tmdb.org/t/p/w92${posterPath}` : null);

/**
 * Fix match: search TMDB (movies or shows) and point this title at the right entry. Within the
 * same type the title is repointed in place, so watch history and ratings stay.
 */
export const FixMatchModal = ({
  kind,
  id,
  title,
  year,
  tmdbId,
  filePath,
  onClose,
  onDone,
}: {
  kind: MatchKind;
  id: string;
  title: string;
  year: number | null;
  tmdbId: number | null | undefined;
  filePath: string;
  onClose: () => void;
  onDone: (result: IRematchResult) => void;
}) => {
  const [q, setQ] = useState(year ? `${title} ${year}` : title);
  const [searchKind, setSearchKind] = useState<MatchKind>(kind);
  const [hits, setHits] = useState<IHit[] | null>(null);
  const [selected, setSelected] = useState<number | null>(tmdbId ?? null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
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
      void getJson<IHit[]>(`/api/metadata/search?type=${searchKind}&q=${encodeURIComponent(term)}`)
        .then((rows) => { if (seq.current === mine) setHits(rows); })
        .catch(() => { if (seq.current === mine) setHits([]); });
    }, 300);
    return () => clearTimeout(timer);
  }, [q, searchKind]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const isCurrent = (hit: IHit) => searchKind === kind && hit.id === tmdbId;
  const picked = hits?.find((hit) => hit.id === selected) || null;
  const canApply = Boolean(picked) && !(picked && isCurrent(picked)) && !saving;
  const crossKind = searchKind !== kind;

  const apply = async () => {
    if (!picked || isCurrent(picked)) {
      setError(picked ? 'That is the current match. Pick a different title.' : 'Pick the right title first.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const base = kind === 'movie' ? `/api/movies/${id}` : `/api/series/${id}`;
      const result = await postJson<IRematchResult>(`${base}/rematch`, { tmdbId: picked.id, as: searchKind });
      onDone(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply the match');
      setSaving(false);
    }
  };

  const countLabel = hits === null
    ? 'Searching TMDB…'
    : `${hits.length} ${hits.length === 1 ? 'result' : 'results'} on TMDB`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={() => { if (!saving) onClose(); }} />
      <div role="dialog" aria-label="Fix match" className="relative flex max-h-full w-[min(640px,100%)] flex-col overflow-hidden rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]">
        <div className="flex items-start gap-4 px-7 pt-6">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 font-display text-[26px] font-bold tracking-[-0.01em]">Fix match</h2>
            <div className="mt-1.5 text-sm text-text-2">
              Pick the right title on TMDB. Title, artwork, cast and overview are replaced; your watch history and ratings stay.
            </div>
          </div>
          <button type="button" title="Close (Esc)" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-text-2 hover:bg-surface-3 hover:text-text-1" onClick={onClose}>×</button>
        </div>

        <div className="mx-7 mt-5 flex flex-col gap-1.5 rounded-[10px] border border-surface-2 bg-bg px-3.5 py-3">
          <div className="flex items-center gap-2.5">
            <span className="w-24 shrink-0 font-mono text-[10px] tracking-[0.08em] text-text-3">MATCHED TO</span>
            <span className="min-w-0 truncate text-sm font-medium">
              {title}{year ? ` (${year})` : ''}{tmdbId ? ` · TMDB #${tmdbId}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="w-24 shrink-0 font-mono text-[10px] tracking-[0.08em] text-text-3">FILE</span>
            <span className="min-w-0 truncate font-mono text-xs text-text-2" title={filePath}>{filePath || '—'}</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 px-7 pt-4">
          <label className="flex h-11 min-w-[280px] flex-1 items-center gap-2.5 rounded-lg border border-line bg-bg px-3.5 focus-within:border-accent">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#85837D" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input
              value={q}
              onChange={(event) => setQ(event.target.value)}
              autoFocus
              aria-label="Search TMDB"
              placeholder="Title, optionally with year"
              className="min-w-0 flex-1 border-0 bg-transparent text-sm text-text-1 outline-none"
            />
          </label>
          <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
            {(['movie', 'tv'] as MatchKind[]).map((value) => (
              <button
                key={value}
                type="button"
                className="flex h-9 items-center whitespace-nowrap rounded-md px-3.5 text-[13px] font-medium"
                style={{ background: searchKind === value ? '#26262D' : 'transparent', color: searchKind === value ? '#F2F0EB' : '#85837D' }}
                onClick={() => { setSearchKind(value); setSelected(null); }}
              >
                {value === 'movie' ? 'Movie' : 'TV'}
              </button>
            ))}
          </div>
        </div>
        <div className="px-7 pt-3 text-xs text-text-3">
          {countLabel}
          {crossKind ? (
            <span className="text-accent"> · Switching to {searchKind === 'tv' ? 'a TV show' : 'a movie'}: this title&apos;s watch history isn&apos;t kept.</span>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-5 pb-4 pt-2">
          {(hits || []).map((hit) => {
            const on = hit.id === selected;
            const poster = tmdbPoster(hit.posterPath);
            return (
              <button
                key={hit.id}
                type="button"
                className="flex items-center gap-3.5 rounded-[10px] px-2 py-2.5 text-left hover:bg-surface-2"
                style={{ background: on ? '#E8BC5A14' : undefined, boxShadow: `inset 0 0 0 1px ${on ? '#E8BC5A66' : 'transparent'}` }}
                onClick={() => { setSelected(hit.id); setError(''); }}
              >
                <div
                  className="aspect-[2/3] w-11 shrink-0 rounded bg-cover bg-center outline outline-1 -outline-offset-1 outline-white/10"
                  style={{ backgroundImage: poster ? `url(${poster})` : posterTone(hit.title) }}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[15px] font-medium">{hit.title}</span>
                    {hit.year ? <span className="shrink-0 font-mono text-xs text-text-3">{hit.year}</span> : null}
                    {isCurrent(hit) ? (
                      <span className="shrink-0 rounded border border-line px-1.5 py-px font-mono text-[10px] tracking-[0.06em] text-text-2">CURRENT</span>
                    ) : null}
                  </div>
                  <span className="truncate text-[13px] text-text-2">{hit.overview || 'No overview on TMDB'}</span>
                </div>
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px]" style={{ borderColor: on ? '#E8BC5A' : '#4A4943' }}>
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: on ? '#E8BC5A' : 'transparent' }} />
                </span>
              </button>
            );
          })}
          {hits && !hits.length ? (
            <div className="px-4 py-10 text-center text-sm text-text-3">No titles found. Try a shorter name or switch between Movie and TV.</div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-7 py-4">
          {error ? <span className="mr-auto text-[13px] text-danger">{error}</span> : null}
          {saving ? <span className="mr-auto text-[13px] text-text-2">Matching and refreshing metadata… long shows can take a minute.</span> : null}
          <button type="button" className="flex h-11 items-center rounded-lg bg-surface-2 px-[18px] text-sm font-medium hover:bg-surface-3" onClick={onClose} disabled={saving}>Cancel</button>
          <button
            type="button"
            className="flex h-11 items-center rounded-lg px-[18px] text-sm font-semibold"
            style={{ background: canApply ? '#E8BC5A' : '#26262D', color: canApply ? '#1A1200' : '#85837D' }}
            onClick={() => { void apply(); }}
          >
            <BusyLabel busy={saving} label="Apply match" busyLabel="Matching…" />
          </button>
        </div>
      </div>
    </div>
  );
};

/** Confirms sending every file of a title back to Unmatched. */
export const UnmatchDialog = ({
  kind,
  id,
  title,
  fileCount,
  onClose,
  onDone,
}: {
  kind: MatchKind;
  id: string;
  title: string;
  fileCount: number;
  onClose: () => void;
  onDone: () => void;
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      await postJson(`/api/${kind === 'movie' ? 'movies' : 'series'}/${id}/unmatch`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unmatch');
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={() => { if (!busy) onClose(); }} />
      <div role="dialog" aria-label="Unmatch" className="relative w-[min(460px,100%)] rounded-[14px] border border-line bg-surface-1 p-7 shadow-[0_32px_80px_#000000cc]">
        <h2 className="m-0 font-display text-[22px] font-bold">Unmatch {title}?</h2>
        <p className="mt-2 text-sm leading-relaxed text-text-2">
          {fileCount === 0
            ? 'It has no files left.'
            : `${fileCount === 1 ? 'Its file goes' : `Its ${fileCount} files go`} back to Unmatched, where you can match ${fileCount === 1 ? 'it' : 'them'} again.`}
          {' '}{kind === 'movie' ? 'The movie' : 'The show'} and its watch history are removed from your library. Nothing is deleted from disk.
        </p>
        {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="flex h-10 items-center rounded-lg bg-danger px-4 text-sm font-semibold text-white hover:brightness-110" onClick={() => { void run(); }} disabled={busy}>
            <BusyLabel busy={busy} label="Unmatch" busyLabel="Unmatching…" />
          </button>
        </div>
      </div>
    </div>
  );
};

export const rematchPath = (result: IRematchResult) => (result.kind === 'movie' ? `/movies/${result.id}` : `/tv/${result.id}`);
export const rematchToast = (result: IRematchResult) => `Matched to ${result.title}${result.year ? ` (${result.year})` : ''}`;

/** A short toast, also shown when another page navigated here with `state: { toast }`. */
export const useMatchToast = () => {
  const location = useLocation();
  const [toast, setToast] = useState('');
  useEffect(() => {
    const text = (location.state as { toast?: string } | null)?.toast;
    if (text) setToast(text);
  }, [location.key, location.state]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  return [toast, setToast] as const;
};

export const MatchToast = ({ text }: { text: string }) => (text ? (
  <div className="fixed bottom-8 left-1/2 z-[60] -translate-x-1/2 rounded-lg bg-text-1 px-[18px] py-3 text-sm font-medium text-bg shadow-[0_12px_32px_#00000099]">{text}</div>
) : null);
