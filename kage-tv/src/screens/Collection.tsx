import type { IAlbumDetail, IAudioCollectionDetail, IMusicPlaylistDetail } from '@kage/shared';
import { go } from '../app/router';
import { api } from '../app/session';
import { hueOf } from '../lib/art';
import { clock, plural } from '../lib/format';
import { albumTrackItem, musicTrackItem, partItem, totalLength } from '../lib/queue';
import { useQuery } from '../lib/query';
import { IQueueItem, useAudio } from '../player/audio';
import { Art } from '../ui/Art';
import { F } from '../ui/Focusable';
import { PlayIcon, ShuffleIcon } from '../ui/icons';
import { Btn, Failed, Loading } from '../ui/parts';
import { ScreenProps } from './types';

interface IRowView {
  key: string;
  n: string;
  title: string;
  sub: string;
  dur: string;
  dim?: boolean;
}

/** What the page shows, whichever kind of collection it is. */
interface IView {
  kicker: string;
  title: string;
  sub: string;
  artistId?: string;
  cover: string | null;
  meta: string;
  queue: IQueueItem[];
  rows: IRowView[];
  from: string;
  shuffle: boolean;
  /** Where Play starts (audio collections: the resume point). */
  startIndex: number;
  startAt?: number;
  playLabel: string;
  /** A soundtrack's film in the library. */
  movie?: { id: string; title: string };
}

const ALBUM_KIND: Record<string, string> = { album: 'Album', single: 'Single', compilation: 'Compilation', soundtrack: 'Soundtrack' };

const albumView = (a: IAlbumDetail): IView => {
  const tracks = a.tracks ?? [];
  const multiDisc = new Set(tracks.map((t) => t.discNumber ?? 1)).size > 1;
  const total = tracks.reduce((s, t) => s + (t.duration || 0), 0);
  return {
    kicker: ALBUM_KIND[a.albumKind ?? 'album'] ?? 'Album',
    title: a.title,
    sub: a.artistName,
    artistId: a.artistId,
    cover: a.coverUrl,
    meta: [a.year, plural(tracks.length, 'track'), total ? totalLength(total) : '', a.audioSummary].filter(Boolean).join(' · '),
    queue: tracks.map((t) => albumTrackItem(t, a)),
    rows: tracks.map((t, i) => ({
      key: t.id,
      n: multiDisc && t.trackNumber ? `${t.discNumber ?? 1}-${t.trackNumber}` : String(t.trackNumber ?? i + 1),
      title: t.title,
      sub: t.artistName && t.artistName !== a.artistName ? t.artistName : '',
      dur: t.duration ? clock(t.duration) : '',
    })),
    movie: a.movies?.[0] ? { id: a.movies[0].id, title: a.movies[0].title } : undefined,
    from: 'Album',
    shuffle: true,
    startIndex: 0,
    playLabel: 'Play',
  };
};

const playlistView = (p: IMusicPlaylistDetail): IView => {
  const total = p.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  return {
    kicker: 'Playlist',
    title: p.name,
    sub: p.description || '',
    cover: p.tracks[0]?.coverUrl ?? null,
    meta: [plural(p.tracks.length, 'song'), total ? totalLength(total) : ''].filter(Boolean).join(' · '),
    queue: p.tracks.map(musicTrackItem),
    rows: p.tracks.map((t, i) => ({ key: t.id, n: String(i + 1), title: t.title, sub: `${t.artistName} · ${t.albumTitle}`, dur: t.duration ? clock(t.duration) : '' })),
    from: 'Playlist',
    shuffle: true,
    startIndex: 0,
    playLabel: 'Play',
  };
};

const audioView = (c: IAudioCollectionDetail): IView => {
  const resume = c.progress.resume;
  const startIndex = resume ? Math.max(0, c.parts.findIndex((p) => p.id === resume.partId)) : 0;
  const queue = c.parts.map((p) => partItem(p, c));
  const spoken = c.author ? 'Audiobook' : 'Audio';
  return {
    kicker: c.groupTitle ? `${spoken} · ${c.groupTitle}` : spoken,
    title: c.title,
    sub: c.author || '',
    cover: c.coverUrl,
    meta: [
      c.year,
      plural(c.partCount, c.author ? 'chapter' : 'part'),
      c.duration ? totalLength(c.duration) : '',
      c.progress.finished ? 'Finished' : c.progress.started ? `${totalLength(c.progress.remaining)} left` : '',
    ].filter(Boolean).join(' · '),
    queue,
    rows: c.parts.map((p, i) => ({
      key: p.id,
      n: String(p.episodeNumber ?? i + 1),
      title: p.title,
      sub: [p.airDate, p.playback?.watched ? 'Played' : p.playback && p.playback.positionSeconds > 5 && p.duration ? `${clock(p.duration - p.playback.positionSeconds)} left` : ''].filter(Boolean).join(' · '),
      dur: p.duration ? clock(p.duration) : '',
      dim: Boolean(p.playback?.watched),
    })),
    from: spoken,
    shuffle: false,
    startIndex,
    startAt: resume?.position,
    playLabel: resume && c.progress.started ? 'Continue' : 'Start listening',
  };
};

/** Albums, playlists and audio collections (books, radio shows): art, actions and the track list. */
export const CollectionScreen = ({ params, screen }: ScreenProps<'album' | 'playlist' | 'audioCollection'>) => {
  const { id } = params as { id: string };
  const q = useQuery<IView>(`${screen}:${id}`, async () => {
    if (screen === 'album') return albumView(await api.album(id));
    if (screen === 'playlist') return playlistView(await api.playlist(id));
    return audioView(await api.audioCollection(id));
  }, { staleMs: 15_000 });
  const playingId = useAudio((s) => s.queue[s.index]?.id);
  const playing = useAudio((s) => s.playing);

  if (q.loading) return <Loading />;
  const v = q.data;
  if (!v) return <Failed message={q.error} retry={() => void q.reload()} />;

  const playFrom = (index: number, startAt?: number) => {
    if (!v.queue.length) return;
    const queue = startAt != null ? v.queue.map((item, i) => (i === index ? { ...item, startAt } : item)) : v.queue;
    useAudio.getState().play(queue, index, { from: v.from });
    go('nowPlaying');
  };
  const shuffle = () => {
    useAudio.getState().play(v.queue, 0, { shuffle: true, from: v.from });
    go('nowPlaying');
  };
  const h = hueOf(v.title);

  return (
    <div className="layer" style={{ background: `radial-gradient(90% 80% at 20% 20%,oklch(0.34 0.06 ${h}) 0%,#0B0B0D 70%)` }}>
      <Art src={v.cover} width={520} seed={v.title} label={v.title} style={{ position: 'absolute', left: 'var(--pad)', top: 96, width: 520, height: 520, borderRadius: 14, boxShadow: '0 40px 100px #00000099' }} />
      <div style={{ position: 'absolute', left: 'calc(var(--pad) + 584px)', right: 'var(--pad)', top: 96, bottom: 72, display: 'flex', flexDirection: 'column' }}>
        <div className="kicker">{v.kicker}</div>
        <h1 className="display clamp2" style={{ margin: '14px 0 0', fontSize: 64, lineHeight: 1.02, letterSpacing: '-0.025em' }}>{v.title}</h1>
        {v.sub ? (
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center' }}>
            {v.artistId ? (
              <F k="coll-artist" onOk={() => go('artist', { id: v.artistId! })} className="t2" style={{ height: 52, padding: '0 18px', marginLeft: -18, borderRadius: 26, display: 'flex', alignItems: 'center', gap: 10, fontSize: 28, fontWeight: 500 }}>
                {v.sub}<span style={{ opacity: 0.6 }}>›</span>
              </F>
            ) : <span className="t2 ellip" style={{ fontSize: 28 }}>{v.sub}</span>}
          </div>
        ) : null}
        {v.meta ? <div className="mono t3" style={{ marginTop: 10, fontSize: 20 }}>{v.meta}</div> : null}
        <div style={{ display: 'flex', gap: 16, marginTop: 28 }}>
          <Btn k="coll-play" auto primary icon={<PlayIcon size={22} />} style={{ height: 68, padding: '0 32px', fontSize: 24 }} onOk={() => playFrom(v.startIndex, v.startAt)}>{v.playLabel}</Btn>
          {v.shuffle ? <Btn k="coll-shuffle" icon={<ShuffleIcon size={24} />} style={{ height: 68, padding: '0 28px', fontSize: 24 }} onOk={shuffle}>Shuffle</Btn> : null}
          {v.movie ? <Btn k="coll-movie" style={{ height: 68, padding: '0 28px', fontSize: 24 }} onOk={() => go('movie', { id: v.movie!.id })}>{`From ${v.movie.title}`}</Btn> : null}
          {v.startIndex > 0 ? <Btn k="coll-restart" style={{ height: 68, padding: '0 28px', fontSize: 24 }} onOk={() => playFrom(0, 0)}>From the start</Btn> : null}
        </div>
        <div data-scroll="y" data-pad="24" style={{ margin: '28px -24px 0', flex: '1 1 0', minHeight: 0, overflow: 'hidden' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: 24 }}>
            {v.rows.length ? v.rows.map((r, i) => {
              const on = r.key === playingId;
              return (
                <F key={r.key} k={`tr-${r.key}`} onOk={() => playFrom(i)} className="track" style={{ opacity: r.dim && !on ? 0.6 : 1 }}>
                  <span className="n" style={on ? { opacity: 1, color: 'inherit' } : undefined}>{on ? (playing ? '▶' : '❚❚') : r.n}</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <span className="ellip" style={{ fontSize: 24, fontWeight: 600 }}>{r.title}</span>
                    {r.sub ? <span className="ellip" style={{ fontSize: 19, opacity: 0.7 }}>{r.sub}</span> : null}
                  </div>
                  <span className="d">{r.dur}</span>
                </F>
              );
            }) : <div className="t3" style={{ padding: '10px 24px', fontSize: 24 }}>Nothing in here yet.</div>}
          </div>
        </div>
      </div>
    </div>
  );
};
