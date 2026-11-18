import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { EqBars } from '../components/EqBars';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { PlaylistPicker } from '../components/PlaylistPicker';
import { AlbumDetailSkeleton } from '../components/Skeleton';
import { StarRating } from '../components/StarRating';
import { posterTone, timeLabel } from '../lib/format';
import { useAuth } from '../store/auth';
import { IQueueItem, useMusic } from '../store/music';
import { IAlbumCard, IMusicPlaylist } from '../types';
import { artSized } from '../lib/art';
import { albumKindLabel } from '../lib/album-kind';

const queued = (album: IAlbumCard): IQueueItem[] => (album.tracks || []).map((track) => ({ track, album }));

export const AlbumDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  // Opened from a movie's Soundtrack section: the back link returns there.
  const back = (useLocation().state as { back?: { to: string; label: string } } | null)?.back;
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [album, setAlbum] = useState<IAlbumCard | null>(null);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [playlists, setPlaylists] = useState<IMusicPlaylist[]>([]);
  const [picker, setPicker] = useState<{ ids: string[]; label: string } | null>(null);
  const playAlbum = useMusic((s) => s.playAlbum);
  const setPlaying = useMusic((s) => s.setPlaying);
  const queueNext = useMusic((s) => s.queueNext);
  const queueAppend = useMusic((s) => s.queueAppend);
  const flash = useMusic((s) => s.flash);
  const toggleLike = useMusic((s) => s.toggleLike);
  const setStars = useMusic((s) => s.setStars);
  const current = useMusic((s) => s.ended ? null : s.queue[s.index] || null);
  const playing = useMusic((s) => s.playing);
  const liked = useMusic((s) => s.liked);
  const rated = useMusic((s) => s.rated);
  const idRef = useRef(id);
  idRef.current = id;
  const closeMenu = useCallback(() => setMenu(false), []);

  const load = useCallback(() => {
    if (!id) return;
    const requested = id;
    void getJson<IAlbumCard>(`/api/albums/${requested}`).then((data) => {
      if (idRef.current !== requested) return;
      setAlbum(data);
    });
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setEditing(false); setMenu(false); }, [id]);
  useEffect(() => {
    void getJson<IMusicPlaylist[]>('/api/music/playlists').then(setPlaylists);
  }, []);

  if (!album) return <AlbumDetailSkeleton />;
  const tracks = album.tracks || [];
  const total = tracks.reduce((sum, track) => sum + (track.duration || 0), 0);
  const onThis = current?.album.id === album.id;
  const playLabel = onThis && playing ? 'Pause' : onThis ? 'Resume' : 'Play';
  const compilation = album.albumKind === 'compilation';
  // "Disc 1" / "Disc 2" headers when the album spans discs (track numbers restart per disc).
  const multiDisc = new Set(tracks.map((track) => track.discNumber || 1)).size > 1;
  const moreBy = (album.moreBy || []).filter((row) => row.id !== album.id);
  const switching = Boolean(id && album.id !== id);

  const playFrom = (index: number, shuffle = false) => {
    playAlbum(album, index, shuffle);
  };

  const goArtist = () => {
    navigate(`/music?artist=${encodeURIComponent(album.artistName)}`);
  };

  return (
    <div aria-busy={switching || undefined} aria-label={switching ? 'Loading' : undefined}>
      <PageShell>
        <div className="flex flex-col gap-10">
          <Link to={back?.to || '/music'} className="flex w-fit items-center gap-1.5 text-sm text-text-2 hover:text-text-1">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
            {back?.label || 'Music'}
          </Link>

          <div className="flex flex-wrap items-end gap-10">
            <div
              className={`relative aspect-square w-[280px] max-w-full shrink-0 overflow-hidden rounded-[10px] shadow-[0_30px_70px_#000000b3] ${album.coverUrl ? '' : 'art-edge'}`}
              style={{ background: album.coverUrl ? '#141417' : posterTone(album.title) }}
            >
              {album.coverUrl ? <img src={artSized(album.coverUrl, 320)} alt="" className="art-edge h-full w-full object-cover" /> : (
                <span className="absolute inset-x-0 bottom-0 p-5 font-display text-[26px] font-bold leading-[1.05] text-white/80 [text-wrap:balance]">{album.title}</span>
              )}
            </div>
            <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
              <div className="flex flex-col gap-3">
                <span className="font-mono text-xs tracking-[0.08em] text-accent">{albumKindLabel(album.albumKind).toUpperCase()}</span>
                <h1 className="font-display text-[clamp(36px,5vw,56px)] font-bold leading-none tracking-[-0.03em] [text-wrap:balance]">{album.title}</h1>
                <div className="flex flex-wrap items-center gap-2 text-[15px]">
                  <button type="button" className="font-semibold text-text-1 hover:underline" onClick={goArtist}>{album.artistName}</button>
                  <span className="font-mono text-[13px] text-text-3">
                    {['·', album.year, '·', `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`, total ? `· ${Math.max(1, Math.round(total / 60))} min` : ''].filter(Boolean).join(' ')}
                  </span>
                </div>
                {album.movies?.length ? (
                  <div className="flex flex-wrap gap-2.5">
                    {album.movies.map((movie) => (
                      <Link
                        key={movie.id}
                        to={`/movies/${movie.id}`}
                        className="flex items-center gap-3 rounded-lg bg-surface-1 py-1.5 pl-1.5 pr-4 text-text-1 hover:bg-surface-2 hover:text-text-1"
                      >
                        <span
                          className="art-edge relative h-[48px] w-8 shrink-0 overflow-hidden rounded"
                          style={{ background: posterTone(movie.title) }}
                        >
                          {movie.posterUrl ? <img src={artSized(movie.posterUrl, 64)} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-3">From the movie</span>
                          <span className="truncate text-sm font-semibold">
                            {movie.title}{movie.year ? <span className="font-normal text-text-3"> · {movie.year}</span> : null}
                          </span>
                        </span>
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="relative flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  className="flex h-12 items-center gap-2.5 rounded-lg bg-accent pl-5 pr-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover"
                  onClick={() => { if (onThis) setPlaying(!playing); else playFrom(0, false); }}
                >
                  {onThis && playing ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
                  )}
                  {playLabel}
                </button>
                <button
                  type="button"
                  className="flex h-12 items-center gap-2.5 rounded-lg bg-surface-2 pl-4 pr-5 text-[15px] font-medium hover:bg-surface-3"
                  onClick={() => {
                    playFrom(Math.floor(Math.random() * Math.max(1, tracks.length)), true);
                    flash(`Shuffling ${album.title}`);
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M3 7h3.5c2 0 3.2 1 4.3 2.7l2.4 4.6c1.1 1.7 2.3 2.7 4.3 2.7H21M3 17h3.5c1.2 0 2.1-.4 2.9-1.1M21 7h-3.5c-1.2 0-2.1.4-2.9 1.1M18 4l3 3-3 3M18 14l3 3-3 3" />
                  </svg>
                  Shuffle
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
                    <div className="absolute left-0 top-14 z-[6] w-[220px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                      {[
                        { label: 'Play next', run: () => { queueNext(queued(album)); flash(`${album.title} will play next`); } },
                        { label: 'Add to queue', run: () => { queueAppend(queued(album)); flash(`Added ${tracks.length} tracks to queue`); } },
                        { label: 'Add to playlist…', run: () => setPicker({ ids: tracks.map((track) => track.id), label: `${album.title} · ${tracks.length} tracks` }) },
                        { label: 'Go to artist', run: goArtist },
                        ...(admin ? [{ label: 'Edit metadata', run: () => setEditing(true) }] : []),
                      ].map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          className="flex h-9 w-full items-center rounded-md px-2.5 text-sm hover:bg-surface-3"
                          onClick={() => { setMenu(false); item.run(); }}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </Menu>
              </div>
            </div>
          </div>

          <div className="flex flex-col">
            <div className="grid grid-cols-[48px_minmax(0,1fr)_44px_100px_44px_64px] items-center gap-3 border-b border-surface-2 px-3 pb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">
              <span className="text-center">#</span>
              <span>Title</span>
              <span />
              <span>Rating</span>
              <span />
              <span className="text-right">Time</span>
            </div>
            {tracks.map((track, index) => {
              const on = current?.track.id === track.id;
              const heart = Boolean(liked[track.id]);
              const showArtist = compilation || Boolean(track.artistName && track.artistName !== album.artistName);
              const discStart = multiDisc && (index === 0 || tracks[index - 1].discNumber !== track.discNumber);
              return (
                <Fragment key={track.id}>
                {discStart ? (
                  <div className="px-3 pb-1.5 pt-5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">
                    Disc {track.discNumber || 1}
                  </div>
                ) : null}
                <div
                  className="grid min-h-14 cursor-pointer grid-cols-[48px_minmax(0,1fr)_44px_100px_44px_64px] items-center gap-3 rounded-lg px-3 py-1.5 hover:bg-surface-1"
                  style={{ background: on ? '#141417' : undefined }}
                  onClick={() => { if (on) setPlaying(!playing); else playFrom(index, false); }}
                >
                  <span className="flex justify-center font-mono text-[13px] text-text-3">
                    {on ? <EqBars size={14} playing={playing} /> : (track.trackNumber || index + 1)}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[15px] font-medium" style={{ color: on ? '#E8BC5A' : '#F2F0EB' }}>{track.title}</span>
                    {showArtist && track.artistName ? <span className="text-[13px] text-text-3">{track.artistName}</span> : null}
                  </span>
                  <button
                    type="button"
                    title="Add to playlist"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-text-3 hover:bg-surface-3 hover:text-text-1"
                    onClick={(event) => {
                      event.stopPropagation();
                      setPicker({ ids: [track.id], label: `${track.title} · ${track.artistName || album.artistName}` });
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                  <StarRating size="sm" value={rated[track.id] || 0} onChange={(stars) => setStars(track.id, stars)} />
                  <button
                    type="button"
                    title={heart ? 'Remove from liked' : 'Like'}
                    className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-surface-3"
                    style={{ color: heart ? '#E8BC5A' : '#85837D' }}
                    onClick={(event) => { event.stopPropagation(); toggleLike(track.id); }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill={heart ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                      <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
                    </svg>
                  </button>
                  <span className="text-right font-mono text-[13px] text-text-3">{track.duration ? timeLabel(track.duration) : ''}</span>
                </div>
                </Fragment>
              );
            })}
            <div className="px-3 pt-4 font-mono text-xs text-text-3">{album.audioSummary || `${tracks.length} tracks`}</div>
          </div>

          {moreBy.length && !album.artistName.toLowerCase().startsWith('various') ? (
            <div className="flex flex-col gap-4">
              <div className="font-display text-[22px] font-medium">More by {album.artistName}</div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-5">
                {moreBy.map((row) => (
                  <AlbumCard
                    key={row.id}
                    to={`/music/albums/${row.id}`}
                    title={row.title}
                    artist={[row.year, albumKindLabel(row.albumKind)].filter(Boolean).join(' · ')}
                    imageUrl={row.coverUrl}
                    albumKind={row.albumKind}
                    trackCount={row.trackCount}
                    widthClass="w-full"
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </PageShell>
      {picker ? (
        <PlaylistPicker
          trackIds={picker.ids}
          label={picker.label}
          playlists={playlists}
          onClose={() => setPicker(null)}
          onChanged={setPlaylists}
        />
      ) : null}
      {editing ? (
        <EditMetadataModal
          kind="album"
          id={album.id}
          title={album.title}
          year={album.year}
          artistName={album.artistName}
          albumKindDetected={album.albumKindDetected}
          albumKindOverride={album.albumKindOverride}
          posterUrl={album.coverUrl}
          onClose={() => setEditing(false)}
          onDone={load}
        />
      ) : null}
    </div>
  );
};
