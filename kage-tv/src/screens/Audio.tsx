import type { IAudioCollection } from '@media-ninja/shared';
import { go } from '../app/router';
import { api } from '../app/session';
import { partItem, totalLength } from '../lib/queue';
import { useQuery } from '../lib/query';
import { useAudio } from '../player/audio';
import { Art } from '../ui/Art';
import { F } from '../ui/Focusable';
import { toast } from '../ui/overlays';
import { Failed, Loading, Row, SquareCard } from '../ui/parts';
import { ScreenProps } from './types';

/** Played share of a collection (by time when known). */
const playedShare = (c: IAudioCollection) => {
  if (c.duration > 0) return Math.min(1, Math.max(0, (c.duration - c.progress.remaining) / c.duration));
  return c.partCount ? c.progress.playedCount / c.partCount : 0;
};

/** Pick up a book or show where it stopped (its next part from the start when the last one finished). */
const resume = async (id: string) => {
  try {
    const c = await api.audioCollection(id);
    if (!c.parts.length) return;
    const r = c.progress.resume;
    const index = r ? Math.max(0, c.parts.findIndex((p) => p.id === r.partId)) : 0;
    const queue = c.parts.map((p, i) => partItem(p, c, i === index && r ? r.position : undefined));
    useAudio.getState().play(queue, index, { from: c.author ? 'Audiobook' : 'Audio' });
    go('nowPlaying');
  } catch (err) {
    toast(err instanceof Error ? err.message : "Couldn't start that", '#85837D');
  }
};

const ContinueCard = ({ c, k }: { c: IAudioCollection; k: string }) => (
  <F k={k} onOk={() => void resume(c.id)} className="card" style={{ width: 560, flexDirection: 'row', alignItems: 'center', gap: 20 }}>
    <Art src={c.coverUrl} width={136} seed={c.title} style={{ width: 136, height: 136 }} />
    <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 12 }}>
      <div className="clamp2" style={{ fontSize: 24, fontWeight: 600, lineHeight: 1.2 }}>{c.title}</div>
      <div className="ellip" style={{ fontSize: 20, opacity: 0.72 }}>{[c.author, c.progress.remaining ? `${totalLength(c.progress.remaining)} left` : ''].filter(Boolean).join(' · ')}</div>
      <div style={{ marginTop: 8, height: 6, borderRadius: 3, background: '#ffffff2e' }}>
        <div style={{ width: `${playedShare(c) * 100}%`, height: '100%', borderRadius: 3, background: 'currentColor', opacity: 0.85 }} />
      </div>
    </div>
  </F>
);

/** Audiobooks, radio shows, comedy: continue listening, recently added, then each group. */
export const AudioScreen = (_props: ScreenProps<'audio'>) => {
  const q = useQuery('audio:library', () => api.audioLibrary(), { staleMs: 20_000 });
  if (q.loading) return <Loading />;
  const lib = q.data;
  if (!lib) return <Failed message={q.error} retry={() => void q.reload()} />;

  const byId = new Map(lib.collections.map((c) => [c.id, c]));
  const cont = lib.continueIds.map((id) => byId.get(id)).filter((c): c is IAudioCollection => Boolean(c));
  const recent = [...lib.collections].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
  // One row per group folder ("George Carlin - Discography"); loose books and shows by kind.
  const groups = new Map<string, IAudioCollection[]>();
  for (const c of [...lib.collections].sort((a, b) => a.title.localeCompare(b.title))) {
    const name = c.groupTitle || (c.author ? 'Audiobooks' : 'Shows & albums');
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(c);
  }
  const rows = Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
  const card = (c: IAudioCollection, prefix: string) => (
    <SquareCard key={c.id} k={`${prefix}-${c.id}`} title={c.title} sub={c.author || c.groupTitle || `${c.partCount} parts`} src={c.coverUrl} onOk={() => go('audioCollection', { id: c.id })} />
  );

  return (
    <div className="layer" data-scroll="y" data-st="112" data-pad="56" style={{ overflow: 'hidden' }}>
      <div style={{ padding: '136px 0 120px' }}>
        {!lib.collections.length ? <div className="empty" style={{ padding: '0 96px' }}>No audiobooks or shows yet. Add an audio library in Kage’s settings on a computer.</div> : null}
        {cont.length ? (
          <Row title="Continue listening" first>
            {cont.map((c) => <ContinueCard key={c.id} c={c} k={`cl-${c.id}`} />)}
          </Row>
        ) : null}
        {recent.length ? <Row title="Recently added" first={!cont.length}>{recent.map((c) => card(c, 'ar'))}</Row> : null}
        {rows.map(([name, items], i) => (
          <Row key={name} title={name} extra={items.length > 1 ? String(items.length) : undefined}>
            {items.map((c) => card(c, `ag${i}`))}
          </Row>
        ))}
      </div>
    </div>
  );
};
