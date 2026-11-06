import { useEffect, useState } from 'react';
import { getJson, postJson } from '../api';
import { IMediaFile } from '../types';

interface IHit {
  id: number | string;
  title: string;
  year?: number | null;
  artist?: string;
  mediaType?: string;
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
  onDone: () => void;
}) => {
  const hint = file.matchHint;
  const [query, setQuery] = useState(hint?.title || file.basename.replace(/\.[^.]+$/, ''));
  const [hits, setHits] = useState<IHit[]>([]);
  const [season, setSeason] = useState(hint?.season || 1);
  const [episode, setEpisode] = useState(hint?.episode || 1);
  const [error, setError] = useState('');
  const [searching, setSearching] = useState(false);

  const search = async () => {
    setError('');
    setSearching(true);
    try {
      const year = hint?.year ? `&year=${hint.year}` : '';
      const data = await getJson<IHit[]>(`/api/metadata/search?type=${type}&q=${encodeURIComponent(query)}${year}`);
      setHits(data);
      if (!data.length) setError('No results');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    void search();
    // Search once when the modal opens with the guessed title.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = async (hit: IHit) => {
    try {
      if (type === 'movie') {
        await postJson(`/api/files/${file.id}/match`, { type: 'movie', tmdbId: hit.id });
      } else if (type === 'tv') {
        await postJson(`/api/files/${file.id}/match`, { type: 'episode', tmdbId: hit.id, season, episode });
      } else {
        await postJson(`/api/files/${file.id}/match`, { type: 'track', releaseId: hit.id, title: hint?.title || file.basename });
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Match failed');
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg rounded-[10px] border border-line bg-surface-2 p-6">
        <h2 className="font-display text-[22px] font-medium">Match {file.basename}</h2>
        <p className="mt-1 font-mono text-xs text-text-3">{file.folder}</p>
        <div className="mt-4 flex gap-2">
          <input className="flex-1 rounded-lg border border-line bg-surface-1 px-3 py-2" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" className="rounded-lg bg-accent px-3 text-accent-on" onClick={() => { void search(); }}>
            {searching ? 'Searching…' : 'Search'}
          </button>
        </div>
        {type === 'tv' ? (
          <div className="mt-3 flex gap-2 text-sm">
            <label>S <input type="number" className="w-16 rounded-lg border border-line bg-surface-1 px-2 py-1" value={season} onChange={(e) => setSeason(Number(e.target.value))} /></label>
            <label>E <input type="number" className="w-16 rounded-lg border border-line bg-surface-1 px-2 py-1" value={episode} onChange={(e) => setEpisode(Number(e.target.value))} /></label>
          </div>
        ) : null}
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
        <ul className="mt-4 max-h-64 space-y-2 overflow-y-auto">
          {hits.map((hit) => (
            <li key={String(hit.id)}>
              <button type="button" className="w-full rounded-lg bg-surface-3 px-3 py-2 text-left hover:bg-line" onClick={() => { void pick(hit); }}>
                {hit.title} {hit.year ? `(${hit.year})` : ''} {hit.artist ? `· ${hit.artist}` : ''}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="mt-4 text-sm text-text-3" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
};
