import { go } from '../app/router';
import { api } from '../app/session';
import { hueOf } from '../lib/art';
import { useQuery } from '../lib/query';
import { Art } from '../ui/Art';
import { Failed, Loading, PosterCard, Row } from '../ui/parts';
import { ScreenProps } from './types';

interface ITitle {
  kind: 'movie' | 'show';
  id: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  role: string;
}

const lifeLine = (birthday: string | null | undefined, deathday: string | null | undefined, place: string | null | undefined) => {
  const year = (d: string | null | undefined) => (d ? d.slice(0, 4) : '');
  const life = birthday ? (deathday ? `${year(birthday)}–${year(deathday)}` : `Born ${year(birthday)}`) : '';
  return [life, place].filter(Boolean).join(' · ');
};

/** A person: their photo and name, and what they're in that's in the library. */
export const PersonScreen = ({ params }: ScreenProps<'person'>) => {
  const { tmdbId, name } = params;
  const detail = useQuery(tmdbId ? `person:${tmdbId}` : null, () => api.person(tmdbId!), { staleMs: 600_000 });
  const byName = useQuery(tmdbId ? null : `person-name:${name}`, () => api.searchPerson(name), { staleMs: 600_000 });
  const q = tmdbId ? detail : byName;

  if (q.loading) return <Loading />;
  if (!detail.data && !byName.data) return <Failed message={q.error} retry={() => void q.reload()} />;

  const d = detail.data;
  const titles: ITitle[] = d
    ? d.titles.map((t) => ({ kind: t.kind, id: t.id, title: t.title, year: t.year, posterUrl: t.posterUrl, role: t.character || t.jobs.join(', ') }))
    : [
      ...(byName.data?.movies ?? []).map((m) => ({ kind: 'movie' as const, id: m.id, title: m.title, year: m.year, posterUrl: m.posterUrl, role: '' })),
      ...(byName.data?.series ?? []).map((s) => ({ kind: 'show' as const, id: s.id, title: s.title, year: s.year, posterUrl: s.posterUrl, role: '' })),
    ];
  const shownName = d?.name || name;
  const hue = hueOf(shownName);
  const meta = [`${titles.length} ${titles.length === 1 ? 'title' : 'titles'} in your library`, d ? lifeLine(d.birthday, d.deathday, d.placeOfBirth) : ''].filter(Boolean).join(' · ');

  return (
    <div className="layer" data-scroll="y" data-pad="72" style={{ overflow: 'hidden', background: `radial-gradient(90% 80% at 15% 15%,oklch(0.3 0.05 ${hue}) 0%,#0B0B0D 70%)` }}>
      <div style={{ padding: '140px var(--pad) 0', display: 'flex', alignItems: 'center', gap: 56 }}>
        <Art src={d?.photoUrl} width={280} seed={shownName} person label={shownName} initialsSize={96} style={{ width: 280, borderRadius: 12 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, maxWidth: 1300 }}>
          <div className="kicker">{d?.knownFor || 'Person'}</div>
          <h1 className="display" style={{ margin: 0, fontSize: 76, lineHeight: 1, letterSpacing: '-0.03em' }}>{shownName}</h1>
          <div className="mono t3" style={{ fontSize: 22 }}>{meta}</div>
          {d?.biography ? <p className="t2 clamp3" style={{ margin: 0, fontSize: 24, lineHeight: 1.45 }}>{d.biography}</p> : null}
        </div>
      </div>
      {titles.length ? (
        <Row title="In your library" style={{ paddingTop: 72, paddingBottom: 120 }}>
          {titles.map((t, i) => (
            <PosterCard
              key={`${t.kind}-${t.id}`}
              k={`pr-${t.kind}-${t.id}`}
              auto={i === 0}
              width={260}
              title={t.title}
              sub={[t.role ? `as ${t.role}` : '', t.year].filter(Boolean).join(' · ')}
              src={t.posterUrl}
              onOk={() => (t.kind === 'movie' ? go('movie', { id: t.id }) : go('show', { id: t.id }))}
            />
          ))}
        </Row>
      ) : <div className="empty" style={{ paddingTop: 72 }}>Nothing with {shownName} is in your library.</div>}
    </div>
  );
};
