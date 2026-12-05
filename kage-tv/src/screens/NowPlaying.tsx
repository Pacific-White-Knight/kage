import { go } from '../app/router';
import { api } from '../app/session';
import { hueOf, tint } from '../lib/art';
import { clock } from '../lib/format';
import { setCached, useQuery } from '../lib/query';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { IQueueItem, useAudio } from '../player/audio';
import { Art } from '../ui/Art';
import { F } from '../ui/Focusable';
import { HeartIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, ShuffleIcon } from '../ui/icons';
import { toast, useHints } from '../ui/overlays';
import { Btn } from '../ui/parts';
import { ScreenProps } from './types';

const CTRL = { width: 120, height: 116, borderRadius: 20, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 18, fontWeight: 500 } as const;

/** Synced lyrics around the current line; plain lyrics, or a note, when there are none. */
const Lyrics = ({ item, position }: { item: IQueueItem; position: number }) => {
  const q = useQuery(`lyrics:${item.id}`, () => api.lyrics(item.id), { staleMs: 3_600_000 });
  const lyr = q.data;
  if (q.loading) return <div className="t4" style={{ fontSize: 26 }}>Looking for lyrics…</div>;
  if (!lyr || (!lyr.lines.length && !lyr.plain)) {
    return <div className="t4" style={{ fontSize: 26 }}>{lyr?.instrumental ? 'Instrumental' : 'No lyrics for this song.'}</div>;
  }
  if (!lyr.lines.length) {
    return <div className="t3" style={{ fontSize: 28, lineHeight: 1.6, whiteSpace: 'pre-line', overflow: 'hidden', maxHeight: 700 }}>{lyr.plain}</div>;
  }
  let cur = -1;
  for (let i = 0; i < lyr.lines.length; i += 1) {
    if (lyr.lines[i].t <= position + 0.2) cur = i;
    else break;
  }
  const from = Math.max(0, cur - 3);
  const shown = lyr.lines.slice(from, from + 9);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
      {shown.map((line, j) => {
        const i = from + j;
        const on = i === cur;
        return (
          <div
            key={i}
            className="display"
            style={{ fontSize: on ? 44 : 34, lineHeight: 1.15, color: on ? 'var(--tx)' : i < cur ? '#5A5952' : '#7A7972', transition: 'font-size .3s ease, color .3s ease', fontWeight: on ? 700 : 500 }}
          >
            {line.text || '♪'}
          </div>
        );
      })}
    </div>
  );
};

/** Spoken audio: the parts of the book or show, the playing one highlighted. */
const Parts = ({ queue, index }: { queue: IQueueItem[]; index: number }) => {
  const from = Math.max(0, index - 2);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {queue.slice(from, from + 10).map((p, j) => {
        const on = from + j === index;
        return (
          <div key={p.id} style={{ display: 'flex', gap: 20, alignItems: 'baseline', fontSize: on ? 32 : 26, color: on ? 'var(--tx)' : from + j < index ? '#5A5952' : 'var(--tx3)', fontWeight: on ? 600 : 400 }}>
            <span className="mono" style={{ fontSize: 20, width: 48, flexShrink: 0 }}>{from + j + 1}</span>
            <span className="ellip">{p.title}</span>
          </div>
        );
      })}
    </div>
  );
};

export const NowPlayingScreen = (_props: ScreenProps<'nowPlaying'>) => {
  const s = useAudio();
  const item = s.queue[s.index];
  const likes = useQuery('music:likes', () => api.likes(), { staleMs: 300_000 });

  useHints(item ? [['OK', 'Select'], ['◀ ▶', 'On Play: ±15 s'], ['Back', 'Back']] : null);
  useAction((action) => {
    if (!item) return false;
    const onPlay = focus.key === 'np-play';
    if ((action === 'left' || action === 'right') && onPlay) {
      s.seekBy(action === 'left' ? -15 : 15);
      return true;
    }
    if (action === 'rewind' || action === 'forward') {
      s.seekBy(action === 'rewind' ? -15 : 30);
      return true;
    }
    return false;
  });

  if (!item) {
    return (
      <div className="loading" style={{ flexDirection: 'column', gap: 28 }}>
        <div className="t2" style={{ fontSize: 30 }}>Nothing is playing.</div>
        <Btn k="np-music" auto onOk={() => go('music')}>Go to Music</Btn>
      </div>
    );
  }

  const isTrack = item.kind === 'track';
  const liked = Boolean(likes.data?.trackIds.includes(item.id));
  const toggleLike = async () => {
    try {
      await api.likeSet(item.id, !liked);
      const ids = likes.data?.trackIds ?? [];
      setCached('music:likes', { trackIds: liked ? ids.filter((x) => x !== item.id) : [...ids, item.id] });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't change that", '#85837D');
    }
  };
  const duration = s.duration || item.duration;
  const pct = duration ? Math.min(100, (s.position / duration) * 100) : 0;
  const next = s.queue[s.index + 1] ?? (s.repeat ? s.queue[0] : undefined);
  const h = hueOf(item.album || item.title);

  return (
    <div className="layer" style={{ background: `radial-gradient(80% 90% at 25% 30%,oklch(0.36 0.07 ${h}) 0%,oklch(0.16 0.03 ${h + 30}) 60%,#0B0B0D 100%)` }}>
      <Art src={item.cover} width={520} seed={item.album || item.title} label={item.album} style={{ position: 'absolute', left: 'var(--pad)', top: 88, width: 520, height: 520, borderRadius: 16, boxShadow: '0 40px 120px #000000aa', background: tint(item.album || item.title, 0.5, 0.24) }} />
      <div style={{ position: 'absolute', left: 'var(--pad)', top: 640, width: 780, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="display ellip" style={{ fontSize: 52, lineHeight: 1.05 }}>{item.title}</div>
        <div className="t2 ellip" style={{ fontSize: 28 }}>{[item.artist, item.album !== item.artist ? item.album : ''].filter(Boolean).join(' · ')}</div>
      </div>
      <div className="mono t2" style={{ position: 'absolute', left: 'var(--pad)', top: 784, width: 780, display: 'flex', alignItems: 'center', gap: 20, fontSize: 20 }}>
        <span>{clock(s.position)}</span>
        <div style={{ flex: 1, position: 'relative', height: 8, borderRadius: 4, background: '#ffffff2e' }}>
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, borderRadius: 4, background: 'var(--gold)' }} />
          <div style={{ position: 'absolute', top: '50%', left: `${pct}%`, width: 20, height: 20, margin: '-10px 0 0 -10px', borderRadius: '50%', background: 'var(--tx)' }} />
        </div>
        <span>{duration ? clock(duration) : '–:––'}</span>
      </div>
      <div style={{ position: 'absolute', left: 'var(--pad-list)', top: 836, display: 'flex', gap: 8 }}>
        {isTrack ? (
          <F k="np-shuffle" onOk={() => s.setShuffle(!s.shuffle)} style={{ ...CTRL, background: s.shuffle ? '#ffffff1f' : 'transparent' }}><ShuffleIcon size={34} />{s.shuffle ? 'Shuffle on' : 'Shuffle'}</F>
        ) : (
          <F k="np-back15" onOk={() => s.seekBy(-15)} style={CTRL}><span className="mono" style={{ fontSize: 28, height: 34 }}>−15</span>Back 15s</F>
        )}
        <F k="np-prev" onOk={s.prev} style={CTRL}><PrevIcon size={34} />Previous</F>
        <F k="np-play" auto onOk={s.toggle} style={CTRL}>{s.playing ? <PauseIcon size={34} /> : <PlayIcon size={34} />}{s.playing ? 'Pause' : 'Play'}</F>
        <F k="np-next" onOk={s.next} style={CTRL}><NextIcon size={34} />Next</F>
        {isTrack ? (
          <>
            <F k="np-repeat" onOk={() => s.setRepeat(!s.repeat)} style={{ ...CTRL, background: s.repeat ? '#ffffff1f' : 'transparent' }}><RepeatIcon size={34} />{s.repeat ? 'Repeat on' : 'Repeat'}</F>
            <F k="np-like" onOk={() => void toggleLike()} style={CTRL}><HeartIcon size={34} filled={liked} />{liked ? 'Liked' : 'Like'}</F>
          </>
        ) : (
          <F k="np-fwd30" onOk={() => s.seekBy(30)} style={CTRL}><span className="mono" style={{ fontSize: 28, height: 34 }}>+30</span>Fwd 30s</F>
        )}
      </div>
      <div style={{ position: 'absolute', left: 1000, right: 'var(--pad)', top: 96, bottom: 120, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 16 }}>
          <span className="kicker">{isTrack ? 'Lyrics' : s.from || 'Chapters'}</span>
          {!isTrack ? <span className="mono t4 ellip" style={{ fontSize: 18 }}>{item.album}</span> : null}
        </div>
        <div style={{ marginTop: 48, minHeight: 0, overflow: 'hidden', flex: '1 1 0' }}>
          {isTrack ? <Lyrics item={item} position={s.position} /> : <Parts queue={s.queue} index={s.index} />}
        </div>
        {next ? <div className="mono t3 ellip" style={{ marginTop: 24, fontSize: 20 }}>Up next · {next.title} · {next.artist}</div> : null}
      </div>
    </div>
  );
};
