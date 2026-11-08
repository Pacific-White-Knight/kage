import { KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react';
import { getJson, postJson } from '../api';
import { posterTone } from '../lib/format';
import { useMusic } from '../store/music';
import { IMusicPlaylist } from '../types';
import { TickBox } from './TickBox';

const countLabel = (n: number) => `${n} ${n === 1 ? 'track' : 'tracks'}`;

export const PlaylistPicker = ({
  trackIds,
  label,
  playlists,
  onClose,
  onChanged,
}: {
  trackIds: string[];
  label: string;
  playlists: IMusicPlaylist[];
  onClose: (changed: boolean) => void;
  onChanged: (playlists: IMusicPlaylist[]) => void;
}) => {
  const flash = useMusic((s) => s.flash);
  const setLikedIds = useMusic((s) => s.setLikedIds);
  const [making, setMaking] = useState(false);
  const [name, setName] = useState('');
  const dirty = useRef(false);
  const ready = name.trim().length > 0;
  const close = () => onClose(dirty.current);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // close reads dirty.current; bind once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = async () => {
    const next = await getJson<IMusicPlaylist[]>('/api/music/playlists');
    const liked = next.find((row) => row.id === 'liked');
    if (liked?.trackIds) setLikedIds(liked.trackIds);
    onChanged(next);
  };

  const toggle = async (list: IMusicPlaylist) => {
    const have = new Set(list.trackIds || []);
    const n = trackIds.filter((id) => have.has(id)).length;
    const all = n === trackIds.length;
    dirty.current = true;
    if (all) {
      await postJson(`/api/music/playlists/${encodeURIComponent(list.id)}/tracks/remove`, { trackIds });
      flash(`Removed from ${list.name}`);
    } else {
      const add = trackIds.filter((id) => !have.has(id));
      await postJson(`/api/music/playlists/${encodeURIComponent(list.id)}/tracks`, { trackIds: add });
      flash(`Added ${add.length} ${add.length === 1 ? 'track' : 'tracks'} to ${list.name}`);
    }
    await refresh();
  };

  const create = async () => {
    if (!ready) return;
    const title = name.trim();
    dirty.current = true;
    await postJson('/api/music/playlists', { name: title, trackIds });
    flash(`Created ${title} · ${countLabel(trackIds.length)}`);
    await refresh();
    close();
  };

  const onKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.stopPropagation();
      void create();
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-[50] bg-black/65" onClick={close} />
      <div className="fixed left-1/2 top-1/2 z-[51] flex max-h-[min(620px,calc(100vh-96px))] w-[440px] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[14px] border border-line bg-[#141417] shadow-[0_30px_80px_#000000cc]">
        <div className="flex items-start gap-3 border-b border-line px-5 py-[18px] pr-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-display text-[22px] font-bold">Add to playlist</span>
            <span className="truncate text-[13px] text-text-3">{label}</span>
          </div>
          <button type="button" className="flex h-8 w-8 items-center justify-center rounded-lg text-text-2 hover:bg-surface-1 hover:text-text-1" onClick={close} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {playlists.map((list) => {
            const have = new Set(list.trackIds || []);
            const n = trackIds.filter((id) => have.has(id)).length;
            const all = trackIds.length > 0 && n === trackIds.length;
            const some = n > 0 && !all;
            const sub = `${countLabel(list.trackCount)}${some ? ` · ${n} of these already in` : all ? ' · already in' : ''}`;
            return (
              <button
                key={list.id}
                type="button"
                className="flex min-h-14 w-full items-center gap-3 rounded-lg px-3 hover:bg-surface-1"
                onClick={() => { void toggle(list); }}
              >
                <div
                  className="h-10 w-10 shrink-0 rounded-[5px] outline outline-1 outline-offset-[-1px] outline-white/10"
                  style={{ background: posterTone(list.name, list.kind === 'liked' ? 0.12 : 0.08, list.kind === 'liked' ? 0.62 : 0.36) }}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                  <span className="truncate text-sm font-medium">{list.name}</span>
                  <span className="text-xs text-text-3">{sub}</span>
                </span>
                <TickBox on={all} partial={some} onClick={(event) => { event.preventDefault(); event.stopPropagation(); void toggle(list); }} />
              </button>
            );
          })}
        </div>
        <div className="flex flex-col gap-2.5 border-t border-line px-5 py-[18px] pt-3">
          {making ? (
            <div className="flex gap-2">
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={onKey}
                autoFocus
                placeholder="Playlist name"
                className="h-10 min-w-0 flex-1 rounded-lg border border-accent bg-bg px-3 text-sm text-text-1 outline-none"
              />
              <button
                type="button"
                className="flex h-10 items-center rounded-lg px-4 text-sm font-semibold"
                style={{ background: ready ? '#E8BC5A' : '#26262D', color: ready ? '#1A1200' : '#4A4A54' }}
                onClick={() => { void create(); }}
              >
                Create
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="flex w-fit items-center gap-2 text-sm font-medium text-accent"
              onClick={() => setMaking(true)}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
              New playlist with {trackIds.length === 1 ? 'this track' : `these ${trackIds.length} tracks`}
            </button>
          )}
        </div>
      </div>
    </>
  );
};

export const NewPlaylistDialog = ({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) => {
  const flash = useMusic((s) => s.flash);
  const [name, setName] = useState('');
  const ready = name.trim().length > 0;
  const create = async () => {
    if (!ready) return;
    const title = name.trim();
    const created = await postJson<{ id: string }>('/api/music/playlists', { name: title, trackIds: [] });
    flash(`Created ${title}`);
    onCreated(created.id);
  };
  return (
    <>
      <div className="fixed inset-0 z-[50] bg-black/65" onClick={onClose} />
      <div className="fixed left-1/2 top-1/2 z-[51] w-[400px] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[14px] border border-line bg-[#141417] shadow-[0_30px_80px_#000000cc]">
        <div className="px-5 pb-2 pt-5 font-display text-[22px] font-bold">New playlist</div>
        <div className="flex flex-col gap-3.5 px-5 pb-5 pt-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void create(); if (event.key === 'Escape') onClose(); }}
            autoFocus
            placeholder="Playlist name"
            className="h-11 rounded-lg border border-line bg-bg px-3.5 text-[15px] text-text-1 outline-none focus:border-accent"
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="flex h-10 items-center rounded-lg px-4 text-sm font-semibold"
              style={{ background: ready ? '#E8BC5A' : '#26262D', color: ready ? '#1A1200' : '#4A4A54' }}
              onClick={() => { void create(); }}
            >
              Create
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
