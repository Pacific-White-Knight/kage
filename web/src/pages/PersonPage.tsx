import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getJson } from '../api';
import { ArtImage } from '../components/ArtImage';
import { PosterCard } from '../components/PosterCard';
import { SegmentedControl } from '../components/SegmentedControl';
import { Bone } from '../components/Skeleton';
import { heroBackdrop, posterTone } from '../lib/format';
import { IPersonCredit, IPersonDetail, IPersonRole } from '../types';

type KindFilter = 'all' | 'movie' | 'show';
type View = 'posters' | 'list';
const VIEW_KEY = 'mn-person-view';

/** TMDB's known_for_department as a label above the name. */
const KNOWN_FOR_LABEL: Record<string, string> = {
  Acting: 'Actor',
  Directing: 'Director',
  Writing: 'Writer',
  Production: 'Producer',
  Editing: 'Editor',
  Camera: 'Cinematographer',
  Sound: 'Sound',
  Creator: 'Creator',
};

/** 'YYYY-MM-DD' as a UTC date, so the day doesn't shift with the time zone. */
const dateOf = (value: string | null) => {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  if (!y) return null;
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
};

const dateLabel = (date: Date) => date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const ageAt = (born: Date, at: Date) => {
  let age = at.getUTCFullYear() - born.getUTCFullYear();
  if (at.getUTCMonth() < born.getUTCMonth() || (at.getUTCMonth() === born.getUTCMonth() && at.getUTCDate() < born.getUTCDate())) age -= 1;
  return age;
};

/** TMDB job names that read long on a card. */
const JOB_LABEL: Record<string, string> = {
  'Original Music Composer': 'Composer',
  'Main Title Theme Composer': 'Theme',
};
const jobsLabel = (jobs: string[]) => [...new Set(jobs.map((job) => JOB_LABEL[job] || job))].join(', ');
/** A Sound person who scored films reads as a composer, not "Sound". */
const isComposer = (person: IPersonDetail) => person.knownFor === 'Sound'
  && [...person.titles, ...person.filmography].some((row) => row.jobs.some((job) => job === 'Original Music Composer' || job === 'Music'));

/** "as Neo", "Director", "as Maya · Writer". */
const roleLabel = (role: IPersonRole) => [role.character ? `as ${role.character}` : '', jobsLabel(role.jobs)].filter(Boolean).join(' · ');
/** List column: "Neo", "Director", "Maya · Writer". */
const roleColumn = (role: IPersonRole) => [role.character, jobsLabel(role.jobs)].filter(Boolean).join(' · ') || 'Cast';
const subtitleOf = (row: IPersonRole & { year: number | null }) => [row.year ? String(row.year) : '', roleLabel(row)].filter(Boolean).join(' · ');
const kindLabel = (row: IPersonCredit) => {
  if (row.kind === 'movie') return 'Movie';
  return row.episodes ? `TV · ${row.episodes} episode${row.episodes === 1 ? '' : 's'}` : 'TV';
};
/** A title we don't have opens its TMDB-filled page. */
const titlePath = (row: IPersonCredit) => {
  if (!row.tmdbId) return undefined;
  return row.kind === 'movie' ? `/movies/tmdb/${row.tmdbId}` : `/tv/tmdb/${row.tmdbId}`;
};

const HERO_FADE = 'linear-gradient(90deg,#0B0B0D 0%,#0B0B0Dd9 38%,#0B0B0D33 75%),linear-gradient(0deg,#0B0B0D 0%,#0B0B0D00 45%)';

const viewLoad = (): View => {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'posters'; } catch { return 'posters'; }
};
const viewSave = (view: View) => {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* ignore */ }
};

const SectionTitle = ({ title, count }: { title: string; count: number }) => (
  <div className="flex items-baseline gap-2.5">
    <h2 className="m-0 font-display text-[22px] font-medium">{title}</h2>
    <span className="font-mono text-xs text-text-3">{count}</span>
  </div>
);

const POSTER_GRID = { gridTemplateColumns: 'repeat(auto-fill, 180px)' };

const Bio = ({ text }: { text: string }) => {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  useEffect(() => { setOpen(false); }, [text]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <div className="flex max-w-[680px] flex-col gap-3">
      <p ref={ref} className={`m-0 text-pretty text-[15px] leading-[1.65] text-[#D6D4CE] ${open ? '' : 'line-clamp-3'}`}>{text}</p>
      <div className="flex flex-wrap items-center gap-4">
        {clamped || open ? (
          <button type="button" className="text-[13px] font-medium text-accent hover:text-accent-hover" onClick={() => setOpen((v) => !v)}>
            {open ? 'Show less' : 'Read more'}
          </button>
        ) : null}
        <span className="font-mono text-[11px] text-text-3">From TMDB</span>
      </div>
    </div>
  );
};

const FilmographyList = ({ rows }: { rows: IPersonCredit[] }) => (
  <div className="flex flex-col border-t border-surface-2">
    {rows.map((row) => {
      const to = titlePath(row);
      const className = `-mx-3 grid grid-cols-[56px_36px_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-4 rounded-lg border-b border-surface-2 px-3 py-2.5 text-text-1 hover:bg-surface-1 hover:text-text-1 ${to ? 'cursor-pointer' : 'cursor-default'}`;
      const cells = (
        <>
          <span className="font-mono text-xs text-text-2">{row.year || '—'}</span>
          <div
            className="relative h-[54px] w-9 overflow-hidden rounded outline outline-1 -outline-offset-1 outline-white/10"
            style={{ background: row.posterUrl ? '#141417' : posterTone(row.title) }}
          >
            {row.posterUrl ? <ArtImage src={row.posterUrl} width={36} /> : null}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{row.title}</div>
            <div className="mt-[3px] font-mono text-[11px] text-text-3">{kindLabel(row)}</div>
          </div>
          <span className="truncate text-sm text-text-2">{roleColumn(row)}</span>
        </>
      );
      const key = `${row.kind}:${row.tmdbId}`;
      return to ? <Link key={key} to={to} className={className}>{cells}</Link> : <div key={key} className={className}>{cells}</div>;
    })}
  </div>
);

const PersonSkeleton = () => (
  <section className="relative overflow-hidden px-10">
    <div className="absolute inset-0" style={{ background: HERO_FADE }} />
    <div className="relative flex flex-wrap items-start gap-10 pb-12 pt-[68px]">
      <Bone className="aspect-[2/3] w-[220px] rounded-[10px]" />
      <div className="flex min-w-0 max-w-[720px] flex-[1_1_440px] flex-col gap-[18px] pt-1">
        <Bone className="h-3 w-16" />
        <Bone className="h-12 w-96 max-w-full" />
        <Bone className="h-3 w-72 max-w-full" />
        <Bone className="h-[74px] w-full max-w-[680px]" />
      </div>
    </div>
  </section>
);

/** Person page (/people/:tmdbId): profile, what they're in across the library, full filmography. */
export const PersonPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [person, setPerson] = useState<IPersonDetail | null>(null);
  const [failed, setFailed] = useState(false);
  // Movies first; All when they have no movies outside the library (see `active`).
  const [filter, setFilter] = useState<KindFilter>('movie');
  const [view, setView] = useState<View>(viewLoad);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setPerson(null);
    setFailed(false);
    setFilter('movie');
    getJson<IPersonDetail>(`/api/people/${encodeURIComponent(id)}`)
      .then((data) => { if (!cancelled) setPerson(data); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [id]);

  // Opened directly (no history in the app): Back goes Home.
  const goBack = () => (location.key === 'default' ? navigate('/') : navigate(-1));

  const back = (
    <button type="button" onClick={goBack} className="mt-6 inline-flex items-center gap-2 text-[13px] text-text-2 hover:text-text-1">
      <span className="text-base leading-none">‹</span>Back
    </button>
  );

  if (failed) {
    return (
      <div className="px-10">
        {back}
        <div className="pt-8 text-sm text-text-2">Couldn't load this person. TMDB may be unreachable and nothing in your library credits them.</div>
      </div>
    );
  }
  if (!person) return <PersonSkeleton />;

  const born = dateOf(person.birthday);
  const died = dateOf(person.deathday);
  const meta = [
    born ? (died ? `Born ${dateLabel(born)}` : `Born ${dateLabel(born)} (age ${ageAt(born, new Date())})`) : '',
    died ? (born ? `Died ${dateLabel(died)} (aged ${ageAt(born, died)})` : `Died ${dateLabel(died)}`) : '',
    person.placeOfBirth || '',
  ].filter(Boolean);
  const facts = [
    { k: 'Known for', v: isComposer(person) ? 'Film scores' : person.knownFor },
    { k: 'Also known as', v: person.alsoKnownAs.join(', ') },
    { k: 'Born', v: born ? dateLabel(born) : '' },
    { k: 'Died', v: died ? dateLabel(died) : '' },
    { k: 'Birthplace', v: person.placeOfBirth },
    { k: 'Credits', v: `${person.filmography.length} · ${person.titles.length} in your library` },
  ].filter((fact) => fact.v);

  // Library titles are already in "In your library": the filmography lists only the rest.
  const others = person.filmography.filter((row) => !row.libraryId);
  const counts: Record<KindFilter, number> = {
    all: others.length,
    movie: others.filter((row) => row.kind === 'movie').length,
    show: others.filter((row) => row.kind === 'show').length,
  };
  const active: KindFilter = filter !== 'all' && !counts[filter] ? 'all' : filter;
  const shown = others.filter((row) => active === 'all' || row.kind === active);
  const label = isComposer(person) ? 'Composer' : (person.knownFor && KNOWN_FOR_LABEL[person.knownFor]) || person.knownFor || 'Person';

  return (
    <div>
      <section className="relative overflow-hidden px-10">
        {/* Same colour wash and fade as a title page's hero (TitleHero). */}
        <div className="absolute inset-0" style={{ background: heroBackdrop(person.name, 'movie') }} />
        <div className="absolute inset-0" style={{ background: HERO_FADE }} />
        <div className="relative">
          {back}
          <div className="flex flex-wrap items-start gap-10 pb-12 pt-6">
            <div
              className="relative aspect-[2/3] w-[220px] shrink-0 overflow-hidden rounded-[10px] shadow-poster outline outline-1 -outline-offset-1 outline-white/10"
              style={{ background: person.photoUrl ? '#141417' : 'linear-gradient(160deg,#4A4943,#1C1C21)' }}
            >
              {person.photoUrl ? <ArtImage src={person.photoUrl} width={220} className="object-[50%_20%]" /> : null}
            </div>

            <div className="flex min-w-0 max-w-[720px] flex-[1_1_440px] flex-col gap-[18px] pt-1">
              <div className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-text-3">{label}</div>
              <h1 className="m-0 -mt-1.5 text-balance font-display text-[56px] font-bold leading-none tracking-[-0.03em]">{person.name}</h1>
              {meta.length ? (
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 font-mono text-xs text-text-2">
                  {meta.map((item, index) => (
                    <span key={`${item}:${index}`} className="contents">
                      {index ? <span className="text-[#4A4943]">·</span> : null}
                      <span>{item}</span>
                    </span>
                  ))}
                </div>
              ) : null}
              {person.biography ? <Bio text={person.biography} /> : null}
              {person.offline ? (
                <div className="text-[13px] text-text-3">TMDB couldn't be reached, so this shows only the credits stored with your library.</div>
              ) : null}
            </div>

            {facts.length ? (
              <aside className="ml-auto flex min-w-[240px] flex-[0_1_300px] flex-col rounded-xl border border-white/[0.08] bg-[#0B0B0Db3] px-[18px] pb-[18px] pt-1 backdrop-blur-[12px]">
                {facts.map((fact) => (
                  <div key={fact.k} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 border-b border-surface-2 py-3">
                    <span className="pt-0.5 font-mono text-[11px] uppercase tracking-[0.06em] text-text-3">{fact.k}</span>
                    <span className="text-pretty text-sm text-text-1">{fact.v}</span>
                  </div>
                ))}
                {!person.offline ? (
                  <div className="flex gap-2 pt-3.5">
                    {[
                      ['TMDB', `https://www.themoviedb.org/person/${person.tmdbId}`],
                      ...(person.imdbId ? [['IMDb', `https://www.imdb.com/name/${person.imdbId}`]] : []),
                    ].map(([name, href]) => (
                      <a
                        key={name}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="flex h-[30px] items-center rounded-full border border-line px-3 text-[13px] text-text-2 hover:border-[#4A4943] hover:text-text-1"
                      >
                        {name} ↗
                      </a>
                    ))}
                  </div>
                ) : null}
              </aside>
            ) : null}
          </div>
        </div>
      </section>

      <main className="px-10 pb-24">
        {person.titles.length ? (
          <section className="pb-12">
            <div className="mb-4"><SectionTitle title="In your library" count={person.titles.length} /></div>
            <div className="grid gap-x-4 gap-y-5" style={POSTER_GRID}>
              {person.titles.map((row) => (
                <PosterCard
                  key={`${row.kind}:${row.id}`}
                  to={row.kind === 'movie' ? `/movies/${row.id}` : `/tv/${row.id}`}
                  title={row.title}
                  subtitle={subtitleOf(row)}
                  imageUrl={row.posterUrl}
                  watched={row.watched}
                  progress={row.progress}
                  unwatchedCount={row.unwatchedCount}
                />
              ))}
            </div>
          </section>
        ) : (
          <div className="pb-12 text-sm text-text-2">Nothing in your library features {person.name}.</div>
        )}

        {others.length ? (
          <section>
            <div className="mb-4 flex flex-wrap items-center gap-4">
              <SectionTitle title="Filmography" count={others.length} />
              <div className="ml-auto">
                <SegmentedControl<KindFilter>
                  value={active}
                  onChange={setFilter}
                  options={[
                    { value: 'all', label: 'All', count: counts.all },
                    { value: 'movie', label: 'Movies', count: counts.movie },
                    { value: 'show', label: 'TV', count: counts.show },
                  ]}
                />
              </div>
              <SegmentedControl<View>
                iconOnly
                value={view}
                onChange={(next) => { setView(next); viewSave(next); }}
                options={[
                  { value: 'posters', label: '▦', title: 'Posters' },
                  { value: 'list', label: '☰', title: 'List' },
                ]}
              />
            </div>
            {view === 'list' ? (
              <FilmographyList rows={shown} />
            ) : (
              <div className="grid gap-x-4 gap-y-5" style={POSTER_GRID}>
                {shown.map((row) => (
                  <PosterCard
                    key={`${row.kind}:${row.tmdbId}`}
                    to={titlePath(row)}
                    title={row.title}
                    subtitle={subtitleOf(row)}
                    imageUrl={row.posterUrl}
                  />
                ))}
              </div>
            )}
          </section>
        ) : null}
      </main>
    </div>
  );
};
