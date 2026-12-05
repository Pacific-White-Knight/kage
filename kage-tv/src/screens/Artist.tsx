import { go } from '../app/router';
import { api } from '../app/session';
import { hueOf } from '../lib/art';
import { clock, plural } from '../lib/format';
import { musicTrackItem } from '../lib/queue';
import { useQuery } from '../lib/query';
import { useAudio } from '../player/audio';
import { Art } from '../ui/Art';
import { F } from '../ui/Focusable';
import { PlayIcon, ShuffleIcon } from '../ui/icons';
import { toast } from '../ui/overlays';
import { Btn, Failed, Loading, Row, SquareCard } from '../ui/parts';
import { ScreenProps } from './types';

const ALBUM_KIND: Record<string, string> = { album: 'Album', single: 'Single', compilation: 'Compilation', soundtrack: 'Soundtrack' };

export const ArtistScreen = ({ params }: ScreenProps<'artist'>) => {
  const { id } = params;
  const q = useQuery(`artist:${id}`, () => api.artist(id), { staleMs: 60_000 });
  const playingId = useAudio((s) => s.queue[s.index]?.id);

  if (q.loading) return <Loading />;
  const a = q.data;
  if (!a) return <Failed message={q.error} retry={() => void q.reload()} />;

  /** Every track by the artist (album order), else the popular ones. */
  const playAll = async (shuffle: boolean) => {
    let tracks = a.popular;
    try {
      const all = await api.tracks({ artistId: a.id, limit: 500, sort: 'album' });
      if (all.items.length) tracks = all.items;
    } catch {
      /* the popular tracks will do */
    }
    if (!tracks.length) {
      toast('No tracks to play', '#85837D');
      return;
    }
    useAudio.getState().play(tracks.map(musicTrackItem), 0, { shuffle, from: a.name });
    go('nowPlaying');
  };
  const top = a.popular.slice(0, 10);
  const h = hueOf(a.name);

  return (
    <div className="layer" data-scroll="y" data-pad="72" style={{ overflow: 'hidden', background: `radial-gradient(90% 80% at 15% 15%,oklch(0.32 0.06 ${h}) 0%,#0B0B0D 70%)` }}>
      <div style={{ padding: '120px var(--pad) 0', display: 'flex', alignItems: 'center', gap: 56 }}>
        <Art src={a.imageUrl} width={300} seed={a.name} round label={a.name} initialsSize={104} style={{ width: 300, height: 300 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div className="kicker">Artist{a.genre ? ` · ${a.genre}` : ''}</div>
          <h1 className="display clamp2" style={{ margin: 0, fontSize: 96, lineHeight: 0.95, letterSpacing: '-0.03em' }}>{a.name}</h1>
          <div className="mono t3" style={{ fontSize: 22 }}>{[plural(a.albumCount, 'release'), plural(a.trackCount, 'track')].join(' · ')} in your library</div>
          <div style={{ display: 'flex', gap: 16, marginTop: 12 }}>
            <Btn k="art-play" auto primary icon={<PlayIcon size={22} />} style={{ height: 68, padding: '0 32px', fontSize: 24 }} onOk={() => void playAll(false)}>Play all</Btn>
            <Btn k="art-shuffle" icon={<ShuffleIcon size={24} />} style={{ height: 68, padding: '0 28px', fontSize: 24 }} onOk={() => void playAll(true)}>Shuffle</Btn>
          </div>
        </div>
      </div>

      {top.length ? (
        <section style={{ padding: '64px var(--pad-list) 0' }}>
          <h2 className="display" style={{ margin: '0 24px 16px', fontSize: 36 }}>Top tracks</h2>
          <div style={{ maxWidth: 1300, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {top.map((t, i) => (
              <F
                key={t.id}
                k={`at-${t.id}`}
                className="track"
                onOk={() => {
                  useAudio.getState().play(top.map(musicTrackItem), i, { from: a.name });
                  go('nowPlaying');
                }}
              >
                <span className="n">{t.id === playingId ? '▶' : i + 1}</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <span className="ellip" style={{ fontSize: 24, fontWeight: 600 }}>{t.title}</span>
                  <span className="ellip" style={{ fontSize: 19, opacity: 0.7 }}>{t.albumTitle}</span>
                </div>
                <span className="d">{t.duration ? clock(t.duration) : ''}</span>
              </F>
            ))}
          </div>
        </section>
      ) : null}

      {a.albums.length ? (
        <Row title="Releases" style={{ paddingTop: 56 }}>
          {a.albums.map((x) => (
            <SquareCard key={x.id} k={`ar-${x.id}`} width={280} title={x.title} sub={[ALBUM_KIND[x.albumKind ?? 'album'] ?? 'Album', x.year].filter(Boolean).join(' · ')} src={x.coverUrl} onOk={() => go('album', { id: x.id })} />
          ))}
        </Row>
      ) : null}

      {a.similar?.length ? (
        <Row title="Similar artists" style={{ paddingTop: 56 }}>
          {a.similar.map((x) => (
            <SquareCard key={x.id} k={`as-${x.id}`} width={240} round title={x.name} sub={plural(x.albumCount, 'release')} src={x.imageUrl} onOk={() => go('artist', { id: x.id })} />
          ))}
        </Row>
      ) : null}
      <div style={{ height: 120 }} />
    </div>
  );
};
