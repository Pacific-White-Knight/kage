import { useEffect, useState } from 'react';
import { getJson, postJson } from '../api';
import { posterTone } from '../lib/format';
import { IMediaFile } from '../types';
import { tmdbPoster } from './FixMatchModal';
import { BusyLabel } from './BusyLabel';

export interface IMatchLinked {
  id: string;
  title?: string;
  year?: number | null;
  tmdbId?: number | null;
}

interface IHit {
  id: number | string;
  title: string;
  year?: number | null;
  artist?: string;
  mediaType?: string;
  posterPath?: string | null;
  overview?: string | null;
}

export const MatchModal = ({
  file,
  type,
  onClose,
  onDone,
}: {
  file: IMediaFile;
  type: 'movie' | 'tv' | 'music';
  onClose: () => void;
  /** `linked`: the movie / episode / track the file now points at. */
  onDone: (linked?: IMatchLinked) => void;
}) => {
  const hint = file.matchHint;
  const [query, setQuery] = useState(hint?.title || file.basename.replace(/\.[^.]+$/, ''));
  const [hits, setHits] = useState<IHit[]>([]);
  const [season, setSeason] = useState(hint?.season || 1);
  const [episode, setEpisode] = useState(hint?.episode || 1);
  const [error, setError] = useState('');
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !picking) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, picking]);

  const search = async () => {
    setError('');
    setSearching(true);
    try {
      const year = hint?.year ? `&year=${hint.year}` : '';
      const data = await getJson<IHit[]>(`/api/metadata/search?type=${type}&q=${encodeURIComponent(query)}${year}`);
      setHits(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
      setSearched(true);
    }
  };

  useEffect(() => {
    void search();
    // Search once when the modal opens with the guessed title.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = async (hit: IHit) => {
    setPicking(true);
    setError('');
    try {
      const body = type === 'movie'
        ? { type: 'movie', tmdbId: hit.id }
        : type === 'tv'
          ? { type: 'episode', tmdbId: hit.id, season, episode }
          : { type: 'track', releaseId: hit.id, title: hint?.title || file.basename };
      onDone(await postJson<IMatchLinked>(`/api/files/${file.id}/match`, body));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Match failed');
      setPicking(false);
    }
  };

  const countLabel = searching
    ? 'Searching…'
    : picking
      ? 'Matching…'
      : !searched
        ? ''
        : hits.length
          ? `${hits.length} ${hits.length === 1 ? 'result' : 'results'} · click one to match`
          : 'No results. Try a shorter name.';

  const numClass = 'h-11 w-20 rounded-lg border border-line bg-bg px-3 text-[15px] text-text-1 outline-none focus:border-accent';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={() => { if (!picking) onClose(); }} />
      <div
        role="dialog"
        aria-label="Match"
        className="relative flex max-h-full w-[min(640px,100%)] flex-col overflow-hidden rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]"
      >
        <div className="flex items-start gap-4 px-7 pt-6">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 font-display text-[26px] font-bold tracking-[-0.01em]">Match</h2>
            <div className="mt-1.5 truncate text-sm font-medium text-text-1" title={file.basename}>{file.basename}</div>
            <div className="mt-0.5 truncate font-mono text-xs text-text-3" title={file.folder}>{file.folder}</div>
          </div>
          <button
            type="button"
            title="Close (Esc)"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-text-2 hover:bg-surface-3 hover:text-text-1"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <form
          className="flex flex-wrap gap-2 px-7 pt-5"
          onSubmit={(event) => { event.preventDefault(); void search(); }}
        >
          <label className="flex h-11 min-w-[240px] flex-1 items-center gap-2.5 rounded-lg border border-line bg-bg px-3.5 focus-within:border-accent">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#85837D" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoFocus
              aria-label="Search"
              placeholder={type === 'music' ? 'Album, optionally with artist' : 'Title, optionally with year'}
              className="min-w-0 flex-1 border-0 bg-transparent text-sm text-text-1 outline-none"
            />
          </label>
          {type === 'tv' ? (
            <>
              <label className="flex items-center gap-2 text-[13px] font-medium text-text-2">
                Season
                <input type="number" min={0} aria-label="Season" className={numClass} value={season} onChange={(e) => setSeason(Number(e.target.value))} />
              </label>
              <label className="flex items-center gap-2 text-[13px] font-medium text-text-2">
                Episode
                <input type="number" min={1} aria-label="Episode" className={numClass} value={episode} onChange={(e) => setEpisode(Number(e.target.value))} />
              </label>
            </>
          ) : null}
          <button type="submit" className="flex h-11 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-on hover:brightness-110">
            <BusyLabel busy={searching} label="Search" busyLabel="Searching…" />
          </button>
        </form>
        <div className="px-7 pt-3 text-xs text-text-3">
          {countLabel}
        </div>
        {error ? <p className="mx-7 mt-2 text-[13px] text-danger">{error}</p> : null}

        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-5 pb-5 pt-2">
          {hits.map((hit) => {
            const poster = type === 'music' ? null : tmdbPoster(hit.posterPath);
            return (
              <button
                key={String(hit.id)}
                type="button"
                disabled={picking}
                className="flex items-center gap-3.5 rounded-[10px] px-2 py-2.5 text-left hover:bg-surface-2 disabled:opacity-60"
                onClick={() => { void pick(hit); }}
              >
                {type === 'music' ? null : (
                  <div
                    className="aspect-[2/3] w-11 shrink-0 rounded bg-cover bg-center outline outline-1 -outline-offset-1 outline-white/10"
                    style={{ backgroundImage: poster ? `url(${poster})` : posterTone(hit.title) }}
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[15px] font-medium">{hit.title}</span>
                    {hit.year ? <span className="shrink-0 font-mono text-xs text-text-3">{hit.year}</span> : null}
                  </div>
                  {hit.artist || hit.overview ? (
                    <span className="truncate text-[13px] text-text-2">{hit.artist || hit.overview}</span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
