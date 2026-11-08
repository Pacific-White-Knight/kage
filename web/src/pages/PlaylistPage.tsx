import { KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { deleteJson, getJson, postJson, putJson } from '../api';
import { EqBars } from '../components/EqBars';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { AlbumDetailSkeleton } from '../components/Skeleton';
import { StarRating } from '../components/StarRating';
import { posterTone, timeLabel } from '../lib/format';
import { trackAsQueue } from '../lib/music-queue';
import { useMusic } from '../store/music';
import { IAlbumCard, IMusicPlaylistDetail, IMusicTrack } from '../types';

export const PlaylistPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [list, setList] = useState<IMusicPlaylistDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState('');
  const playItems = useMusic((s) => s.playItems);
  const setPlaying = useMusic((s) => s.setPlaying);
  const flash = useMusic((s) => s.flash);
  const setLikedIds = useMusic((s) => s.setLikedIds);
  const setStars = useMusic((s) => s.setStars);
  const rated = useMusic((s) => s.rated);
  const current = useMusic((s) => (s.ended ? null : s.queue[s.index] || null));
  const playing = useMusic((s) => s.playing);
  const idRef = useRef(id);
  idRef.current = id;
  const closeMenu = useCallback(() => setMenu(false), []);

  const load = useCallback(() => {
    if (!id) return;
    const requested = id;
    void getJson<IMusicPlaylistDetail>(`/api/music/playlists/${encodeURIComponent(requested)}`).then((data) => {
      if (idRef.current !== requested) return;
      setList(data);
      setMissing(false);
      if (data.id === 'liked' && data.trackIds) setLikedIds(data.trackIds);
    }).catch(() => {
      if (idRef.current === requested) setMissing(true);
    });
  }, [id, setLikedIds]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setMenu(false); setRenaming(false); }, [id]);

  if (missing) {
    return (
      <PageShell>
        <div className="py-24 text-center text-sm text-text-3">Playlist not found.</div>
      </PageShell>
    );
  }
  if (!list) return <AlbumDetailSkeleton />;

  const tracks = list.tracks || [];
  const queued = (rows: IMusicTrack[]) => rows.map((track) => trackAsQueue(track, {
    id: track.albumId,
    title: track.albumTitle,
    year: track.albumYear ?? null,
    artistName: track.artistName,
    coverUrl: track.coverUrl,
    coverColor: track.coverColor,
  } as IAlbumCard));
  const items = queued(tracks);
  const onThis = current && tracks.some((track) => track.id === current.track.id);
  const playLabel = onThis && playing ? 'Pause' : onThis ? 'Resume' : 'Play';
  const editable = list.kind !== 'liked';
  const total = list.durationSeconds || tracks.reduce((sum, track) => sum + (track.duration || 0), 0);

  const playFrom = (index: number, shuffle = false) => {
    playItems(items, index, shuffle);
  };

  const commitRename = async () => {
    const next = renameVal.trim();
    setRenaming(false);
    if (!next || next === list.name) return;
    const updated = await putJson<{ name: string }>(`/api/music/playlists/${encodeURIComponent(list.id)}`, { name: next });
    setList((current) => current ? { ...current, name: updated.name } : current);
  };

  const onRenameKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') void commitRename();
    if (event.key === 'Escape') setRenaming(false);
  };

  const removeTrack = async (track: IMusicTrack) => {
    await postJson(`/api/music/playlists/${encodeURIComponent(list.id)}/tracks/remove`, { trackIds: [track.id] });
    setList((current) => {
      if (!current) return current;
      const nextTracks = current.tracks.filter((row) => row.id !== track.id);
      const nextIds = (current.trackIds || []).filter((id) => id !== track.id);
      if (current.id === 'liked') setLikedIds(nextIds);
      return {
        ...current,
        tracks: nextTracks,
        trackIds: nextIds,
        trackCount: nextTracks.length,
        durationSeconds: Math.round(nextTracks.reduce((sum, row) => sum + (row.duration || 0), 0)),
      };
    });
    flash(`Removed ${track.title}`);
  };

  const destroy = async () => {
    await deleteJson(`/api/music/playlists/${encodeURIComponent(list.id)}`);
    flash(`Deleted ${list.name}`);
    navigate('/music?tab=playlists');
  };

  return (
    <PageShell>
      <div className="flex flex-col gap-10">
        <Link to="/music?tab=playlists" className="flex w-fit items-center gap-1.5 text-sm text-text-2 hover:text-text-1">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 5l-7 7 7 7" />
          </svg>
          Playlists
        </Link>

        <div className="flex flex-wrap items-end gap-10">
          <div
            className="aspect-square w-[240px] max-w-full shrink-0 rounded-[10px] shadow-[0_30px_70px_#000000b3] outline outline-1 outline-offset-[-1px] outline-white/10"
            style={{ background: posterTone(list.name, list.kind === 'liked' ? 0.12 : 0.08, list.kind === 'liked' ? 0.62 : 0.36) }}
          />
          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
            <div className="flex flex-col gap-3">
              <span className="font-mono text-xs tracking-[0.08em] text-accent">PLAYLIST</span>
              {renaming ? (
                <input
                  value={renameVal}
                  onChange={(event) => setRenameVal(event.target.value)}
                  onKeyDown={onRenameKey}
                  onBlur={() => { void commitRename(); }}
                  autoFocus
                  className="w-full min-w-0 rounded-lg border border-accent bg-surface-1 px-3 py-1 font-display text-[clamp(36px,5vw,56px)] font-bold leading-none tracking-[-0.03em] text-text-1 outline-none"
                />
              ) : (
                <h1 className="font-display text-[clamp(36px,5vw,56px)] font-bold leading-none tracking-[-0.03em] [text-wrap:balance]">{list.name}</h1>
              )}
              <span className="font-mono text-[13px] text-text-3">
                {`${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}${total ? ` · ${Math.max(1, Math.round(total / 60))} min` : ''}`}
              </span>
            </div>
            <div className="relative flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                className="flex h-12 items-center gap-2.5 rounded-lg bg-accent pl-5 pr-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover"
                onClick={() => {
                  if (onThis) setPlaying(!playing);
                  else playFrom(0, false);
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" />
                </svg>
                {playLabel}
              </button>
              <button
                type="button"
                title="Shuffle"
                className="flex h-12 w-12 items-center justify-center rounded-lg bg-surface-2 hover:bg-surface-3"
                onClick={() => { playFrom(0, true); flash(`Shuffling ${list.name}`); }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M3 7h3.5c2 0 3.2 1 4.3 2.7l2.4 4.6c1.1 1.7 2.3 2.7 4.3 2.7H21M3 17h3.5c1.2 0 2.1-.4 2.9-1.1M21 7h-3.5c-1.2 0-2.1.4-2.9 1.1M18 4l3 3-3 3M18 14l3 3-3 3" />
                </svg>
              </button>
              {editable ? (
                <>
                  <button
                    type="button"
                    className="flex h-12 items-center gap-2 rounded-lg bg-surface-2 pl-3.5 pr-[18px] text-[15px] font-medium hover:bg-surface-3"
                    onClick={() => navigate(`/music?tab=tracks&addTo=${encodeURIComponent(list.id)}`)}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                    Add tracks
                  </button>
                  <Menu open={menu} onClose={closeMenu}>
                    <button
                      type="button"
                      title="More"
                      className="flex h-12 w-12 items-center justify-center rounded-lg text-xl tracking-widest hover:bg-surface-3"
                      style={{ background: menu ? '#26262D' : '#1C1C21' }}
                      onClick={() => setMenu((open) => !open)}
                    >
                      ⋯
                    </button>
                    {menu ? (
                      <div className="absolute left-0 top-14 z-[6] w-[200px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                        <button
                          type="button"
                          className="flex h-9 w-full items-center rounded-md px-2.5 text-sm hover:bg-surface-3"
                          onClick={() => { setMenu(false); setRenameVal(list.name); setRenaming(true); }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="flex h-9 w-full items-center rounded-md px-2.5 text-sm text-danger hover:bg-surface-3"
                          onClick={() => { setMenu(false); void destroy(); }}
                        >
                          Delete playlist
                        </button>
                      </div>
                    ) : null}
                  </Menu>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {tracks.length ? (
          <div className="flex flex-col">
            <div className="grid grid-cols-[48px_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_100px_64px_44px] items-center gap-3 border-b border-surface-2 px-3 pb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">
              <span className="text-center">#</span>
              <span>Title</span>
              <span>Artist</span>
              <span>Album</span>
              <span>Rating</span>
              <span className="text-right">Time</span>
              <span />
            </div>
            {tracks.map((track, index) => {
              const on = current?.track.id === track.id;
              return (
                <div
                  key={`${track.id}-${index}`}
                  className="grid min-h-[52px] cursor-pointer grid-cols-[48px_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_100px_64px_44px] items-center gap-3 rounded-lg px-3 py-1 hover:bg-surface-1"
                  style={{ background: on ? '#141417' : undefined }}
                  onClick={() => { if (on) setPlaying(!playing); else playFrom(index, false); }}
                >
                  <span className="flex justify-center font-mono text-[13px] text-text-3">
                    {on ? <EqBars size={14} playing={playing} /> : index + 1}
                  </span>
                  <span className="truncate text-[15px] font-medium" style={{ color: on ? '#E8BC5A' : '#F2F0EB' }}>{track.title}</span>
                  <span className="truncate text-[13px] text-text-2">{track.artistName}</span>
                  <Link
                    to={`/music/albums/${track.albumId}`}
                    className="truncate text-[13px] text-text-2 hover:text-text-1 hover:underline"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {track.albumTitle}
                  </Link>
                  <StarRating size="sm" value={rated[track.id] || 0} onChange={(stars) => setStars(track.id, stars)} />
                  <span className="text-right font-mono text-[13px] text-text-3">{track.duration ? timeLabel(track.duration) : ''}</span>
                  <button
                    type="button"
                    title={list.kind === 'liked' ? 'Remove from Liked' : 'Remove from playlist'}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-text-3 hover:bg-surface-3 hover:text-danger"
                    onClick={(event) => { event.stopPropagation(); void removeTrack(track); }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center gap-4 rounded-xl border border-dashed border-line px-6 py-[72px] text-center">
            <div className="font-display text-[22px] font-medium">No tracks yet</div>
            <div className="text-sm text-text-3">Filter your library, select tracks and add them here in one go.</div>
            {editable ? (
              <button
                type="button"
                className="flex h-10 items-center rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on"
                onClick={() => navigate(`/music?tab=tracks&addTo=${encodeURIComponent(list.id)}`)}
              >
                Add tracks
              </button>
            ) : (
              <div className="text-sm text-text-3">Tap the heart on any track to add it here.</div>
            )}
          </div>
        )}
      </div>
    </PageShell>
  );
};
