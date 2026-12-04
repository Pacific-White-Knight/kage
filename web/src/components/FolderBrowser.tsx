import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { getJson, postJson } from '../api';
import { IServerFolders } from '../types';

const FolderIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

const DriveIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 14h.01M11 14h6" />
  </svg>
);

/**
 * A folder on the server, picked in the app: the server lists its own drives and folders, so it
 * works the same from a browser on a tablet, the desktop app on another PC, Windows or a Mac.
 */
export const FolderBrowser = ({ title, initialPath, onPick, onClose }: {
  title: string;
  /** Opens here when it exists on the server; otherwise at the drives. */
  initialPath?: string | null;
  onPick: (path: string) => void;
  onClose: () => void;
}) => {
  const [listing, setListing] = useState<IServerFolders | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const open = useCallback(async (dir: string | null, fallback = false) => {
    setLoading(true);
    setError('');
    try {
      const query = dir ? `?path=${encodeURIComponent(dir)}${fallback ? '&nearest=1' : ''}` : '';
      const next = await getJson<IServerFolders>(`/api/library/folders${query}`);
      setListing(next);
      setTyped(next.path ?? '');
      setNewName(null);
      listRef.current?.scrollTo({ top: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that folder');
      if (fallback) await open(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void open(initialPath?.trim() || null, true);
  }, [initialPath, open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const go = (event: FormEvent) => {
    event.preventDefault();
    void open(typed.trim() || null);
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!listing?.path || newName === null) return;
    setError('');
    try {
      const next = await postJson<IServerFolders>('/api/library/folders', { parent: listing.path, name: newName });
      setListing(next);
      setTyped(next.path ?? '');
      setNewName(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not make the folder');
    }
  };

  const here = listing?.path ?? null;
  // The drive / volume the folder is on (the longest place it's inside).
  const activePlace = here
    ? (listing?.places ?? []).filter((place) => here.toLowerCase().startsWith(place.path.toLowerCase()))
      .sort((x, y) => y.path.length - x.path.length)[0]?.path ?? null
    : null;
  const row = 'flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-surface-2';
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={onClose} />
      <div role="dialog" aria-label={title} className="relative flex max-h-full w-[min(640px,100%)] flex-col gap-4 rounded-[14px] border border-line bg-surface-1 p-6 shadow-[0_32px_80px_#000000cc]">
        <div>
          <h2 className="m-0 font-display text-xl font-bold">{title}</h2>
          <p className="m-0 mt-1 text-[13px] text-text-3">Folders on the server, whichever device you&apos;re using.</p>
        </div>

        <form className="flex gap-2" onSubmit={go}>
          <input
            className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] outline-none focus:border-[#4A4943]"
            aria-label="Folder path"
            placeholder="Folder path"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <button type="submit" className="h-10 shrink-0 rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-line">Go</button>
        </form>

        {listing?.places.length ? (
          <div className="flex flex-wrap gap-1.5">
            {listing.places.map((place) => (
              <button
                key={place.path}
                type="button"
                className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] ${activePlace === place.path ? 'bg-text-1 text-bg' : 'bg-surface-2 text-[#D6D3CC] hover:bg-surface-3 hover:text-text-1'}`}
                onClick={() => { void open(place.path); }}
              >
                <DriveIcon />{place.name}
              </button>
            ))}
          </div>
        ) : null}

        <div ref={listRef} className="h-[340px] overflow-auto rounded-lg border border-line bg-bg p-1.5">
          {here ? (
            <button type="button" className={`${row} text-text-2`} onClick={() => { void open(listing?.parent ?? null); }}>
              <span className="w-4 text-center">↑</span>{listing?.parent ? 'Up' : 'All drives'}
            </button>
          ) : null}
          {listing?.folders.map((folder) => (
            <button key={folder.path} type="button" className={row} onClick={() => { void open(folder.path); }}>
              <span className="text-[#E8BC5A]">{listing.path ? <FolderIcon /> : <DriveIcon />}</span>
              <span className="truncate">{folder.name}</span>
            </button>
          ))}
          {listing && here && !listing.folders.length ? <p className="m-0 px-3 py-2 text-[13px] text-text-3">No folders in here.</p> : null}
          {!listing && loading ? <p className="m-0 px-3 py-2 text-[13px] text-text-3">Loading…</p> : null}
        </div>

        {newName !== null ? (
          <form className="flex gap-2" onSubmit={(event) => { void create(event); }}>
            <input
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-[#4A4943]"
              aria-label="New folder name"
              placeholder="New folder name"
              autoFocus
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
            <button type="submit" className="h-9 shrink-0 rounded-lg bg-surface-3 px-3 text-sm font-medium hover:bg-line">Create</button>
            <button type="button" className="h-9 shrink-0 rounded-lg px-3 text-sm text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => setNewName(null)}>Cancel</button>
          </form>
        ) : null}

        {error ? <p className="m-0 text-[13px] text-danger">{error}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          {here && newName === null ? (
            <button type="button" className="h-10 rounded-lg px-3 text-sm text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => setNewName('')}>New folder</button>
          ) : null}
          <span className="ml-auto" />
          <button type="button" className="h-10 rounded-lg px-4 text-sm text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={onClose}>Cancel</button>
          {here ? (
            <button type="button" className="h-10 max-w-[320px] truncate rounded-lg bg-accent px-4 text-sm font-semibold text-accent-on hover:bg-accent-hover" title={here} onClick={() => onPick(here)}>
              Use this folder
            </button>
          ) : (
            <span className="text-[13px] text-text-3">Open a drive to choose a folder in it</span>
          )}
        </div>
      </div>
    </div>
  );
};
