import { forwardRef, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getJson } from '../api';
import { artSized } from '../lib/art';
import { posterTone, timeLabel } from '../lib/format';
import { IQueueItem, useMusic } from '../store/music';
import { IAlbumCard, IMovieSoundtrack } from '../types';
import { EqBars } from './EqBars';

/** Router state for album links: the album page's back link returns to the movie (AlbumDetailPage). */
type IBackState = { back: { to: string; label: string } };

/** Tracks listed before "All N tracks" expands the rest. */
const PREVIEW_TRACKS = 5;

const totalLabel = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}H ${m}M` : `${m} MIN`;
};

const PlayIcon = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" />
  </svg>
);

const PauseIcon = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
);

/**
 * One soundtrack: cover, title, play, and its tracks, played in the music player. A soundtrack
 * stored as several disc albums ("… CD1", "… CD2") is one card with one running track list.
 */
const SoundtrackCard = ({ soundtrack, backState }: { soundtrack: IMovieSoundtrack; backState: IBackState }) => {
  const cards = soundtrack.albums;
  const first = cards[0];
  const cover = cards.find((card) => card.coverUrl)?.coverUrl || null;
  const idsKey = cards.map((card) => card.id).join(',');
  const [albums, setAlbums] = useState<IAlbumCard[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const playItems = useMusic((s) => s.playItems);
  const setPlaying = useMusic((s) => s.setPlaying);
  const current = useMusic((s) => (s.ended ? null : s.queue[s.index] || null));
  const playing = useMusic((s) => s.playing);

  useEffect(() => {
    let live = true;
    setAlbums(null);
    setExpanded(false);
    void Promise.all(idsKey.split(',').map((albumId) => getJson<IAlbumCard>(`/api/albums/${albumId}`)))
      .then((rows) => { if (live) setAlbums(rows); });
    return () => { live = false; };
  }, [idsKey]);

  // Every disc's tracks in order, each queued with its own album (cover, Now Playing).
  const items = useMemo<IQueueItem[]>(
    () => (albums || []).flatMap((album) => (album.tracks || []).map((track) => ({ track, album }))),
    [albums],
  );
  const count = albums ? items.length : cards.reduce((sum, card) => sum + (card.trackCount || 0), 0);
  const total = items.reduce((sum, item) => sum + (item.track.duration || 0), 0);
  const meta = [
    first.year,
    cards.length > 1 ? `${cards.length} DISCS` : '',
    count ? `${count} ${count === 1 ? 'TRACK' : 'TRACKS'}` : '',
    total ? totalLabel(total) : '',
  ].filter(Boolean).join(' · ');
  const onThis = Boolean(current && cards.some((card) => card.id === current.album.id));
  const playLabel = onThis && playing ? 'Pause' : onThis ? 'Resume' : 'Play';
  const albumTo = `/music/albums/${first.id}`;
  const shown = expanded ? items : items.slice(0, PREVIEW_TRACKS);

  const playFrom = (index: number) => {
    if (items.length) playItems(items, index, false);
  };
  const playAll = () => {
    if (onThis) setPlaying(!playing);
    else playFrom(0);
  };

  return (
    <div className="flex flex-wrap items-start gap-7 rounded-xl border border-line bg-surface-1 p-5">
      <button
        type="button"
        title={playLabel}
        disabled={!albums}
        className={`relative aspect-square w-[180px] shrink-0 overflow-hidden rounded-lg text-left transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A] ${cover ? '' : 'art-edge'}`}
        style={{ background: cover ? '#0B0B0D' : posterTone(soundtrack.title) }}
        onClick={playAll}
      >
        {cover ? (
          <img src={artSized(cover, 200)} alt="" className="art-edge absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-5xl text-white/40" aria-hidden>♪</span>
        )}
      </button>

      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-[1_1_240px]">
            {/* The composer / artist leads; the album title would only repeat the movie's name. */}
            <Link
              to={albumTo}
              state={backState}
              title={soundtrack.title}
              className="block text-[17px] font-semibold leading-snug text-text-1 [text-wrap:pretty] hover:text-text-1 hover:underline"
            >
              {first.artistName}
            </Link>
            {meta ? <div className="mt-1.5 font-mono text-[11px] tracking-[0.04em] text-text-3">{meta}</div> : null}
          </div>
          <button
            type="button"
            disabled={!albums}
            className="flex h-10 items-center gap-2 rounded-full bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
            onClick={playAll}
          >
            {onThis && playing ? <PauseIcon size={11} /> : <PlayIcon size={11} />}
            {playLabel}
          </button>
        </div>

        <div className="flex flex-col border-t border-line pt-2">
          {albums ? shown.map(({ track }, index) => {
            const on = current?.track.id === track.id;
            const otherArtist = track.artistName && track.artistName !== first.artistName ? track.artistName : '';
            return (
              <button
                key={track.id}
                type="button"
                className="-mx-2.5 grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-lg px-2.5 py-[9px] text-left hover:bg-surface-2"
                onClick={() => { if (on) setPlaying(!playing); else playFrom(index); }}
              >
                <span className="flex justify-end font-mono text-xs" style={{ color: on ? '#E8BC5A' : '#85837D' }}>
                  {on ? <EqBars size={12} playing={playing} /> : index + 1 /* one running list, also across discs */}
                </span>
                <span className="truncate text-sm" style={{ color: on ? '#E8BC5A' : '#F2F0EB' }}>
                  {track.title}
                  {otherArtist ? <span className="text-text-3"> · {otherArtist}</span> : null}
                </span>
                <span className="font-mono text-xs text-text-3">{track.duration ? timeLabel(track.duration) : ''}</span>
              </button>
            );
          }) : Array.from({ length: Math.min(PREVIEW_TRACKS, count || PREVIEW_TRACKS) }, (_, index) => (
            <div key={index} className="flex h-[38px] items-center gap-3.5 py-[9px]">
              <span className="h-3 w-7 rounded bg-surface-2" />
              <span className="h-3 rounded bg-surface-2" style={{ width: `${40 + ((index * 17) % 35)}%` }} />
            </div>
          ))}
          {albums && items.length > PREVIEW_TRACKS ? (
            <button
              type="button"
              className="mt-2 self-start text-[13px] font-medium text-accent hover:text-accent-hover"
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? 'Show fewer' : `All ${items.length} tracks`}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
};

/**
 * "Soundtrack" on the movie page: soundtracks from the music library that name this movie
 * (playable). Without one, the page shows the album found online instead (OnlineSoundtrackSection).
 */
export const SoundtrackSection = forwardRef<HTMLElement, {
  soundtracks: IMovieSoundtrack[];
  /** The movie, so the album page's back link returns to it. */
  movie: { id: string; title: string };
}>(({ soundtracks, movie }, ref) => {
  if (!soundtracks.length) return null;
  const single = soundtracks.length === 1;
  const backState: IBackState = { back: { to: `/movies/${movie.id}`, label: movie.title } };
  return (
    <section ref={ref} className="scroll-mt-6">
      <div className="mb-4 flex items-center gap-4">
        <h2 className="m-0 font-display text-[22px] font-medium">{single ? 'Soundtrack' : 'Soundtracks'}</h2>
        {single ? (
          <Link
            to={`/music/albums/${soundtracks[0].albums[0].id}`}
            state={backState}
            className="ml-auto flex items-center gap-1.5 text-[13px] font-medium text-text-2 hover:text-text-1"
          >
            Open album <span className="text-[15px] leading-none">↗</span>
          </Link>
        ) : (
          <span className="font-mono text-xs text-text-3">{soundtracks.length}</span>
        )}
      </div>
      <div className="flex flex-col gap-4">
        {soundtracks.map((soundtrack) => <SoundtrackCard key={soundtrack.albums[0].id} soundtrack={soundtrack} backState={backState} />)}
      </div>
    </section>
  );
});
SoundtrackSection.displayName = 'SoundtrackSection';

/** The "♪ Soundtrack" chip in the movie's meta row; scrolls to the section. */
export const SoundtrackChip = ({ onClick }: { onClick: () => void }) => (
  <button
    type="button"
    title="Jump to soundtrack"
    className="flex items-center gap-[5px] whitespace-nowrap rounded border border-[#4A4943] px-1.5 py-px font-mono text-xs text-text-1 hover:border-accent hover:text-accent"
    onClick={onClick}
  >
    ♪ Soundtrack
  </button>
);
