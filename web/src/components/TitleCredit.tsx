import { Fragment, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IPersonLink } from '../types';

/** "A, B": each name links to its person page when TMDB gave an id. */
const PeopleLinks = ({ people }: { people: IPersonLink[] }) => (
  <>
    {people.map((person, index) => (
      <Fragment key={`${person.id}:${person.name}`}>
        {index ? ', ' : null}
        {person.id ? (
          <Link
            to={`/people/${person.id}`}
            className="text-text-1 underline decoration-white/30 decoration-1 underline-offset-[5px] transition-colors hover:text-accent hover:decoration-accent"
          >
            {person.name}
          </Link>
        ) : <span className="text-text-1">{person.name}</span>}
      </Fragment>
    ))}
  </>
);

const asLinks = (names?: string[]) => (names || []).map((name) => ({ id: null, name }));

/**
 * The hero's credit line: "Directed by A · Music by B", names linking to their person pages.
 * Plain names (no ids, e.g. an older payload) still show, unlinked.
 */
export const TitleCredit = ({ directors, directorLinks, composers }: {
  directors?: string[];
  directorLinks?: IPersonLink[];
  composers?: IPersonLink[];
}) => {
  const groups: Array<[string, IPersonLink[]]> = [
    ['Directed by', directorLinks?.length ? directorLinks : asLinks(directors)],
    ['Music by', composers || []],
  ];
  const parts: ReactNode[] = groups
    .filter(([, people]) => people.length)
    .map(([label, people]) => <span key={label}>{label} <PeopleLinks people={people} /></span>);
  if (!parts.length) return null;
  // Each group is its own flex item, so a narrow window moves a whole "Directed by A, B" to the
  // next line instead of breaking it word by word; a group longer than the line still wraps inside.
  return (
    <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index ? <span className="text-[#4A4943]" aria-hidden>·</span> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
};
