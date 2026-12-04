import { Logger } from '@nestjs/common';
import { nameKey } from './audio-names';

/**
 * Book covers from Open Library (openlibrary.org: free, no key). Search by title (and author when
 * the folder names one), accept only an exact title match, and only when the matches agree on the
 * author, so "Trejo" doesn't pick his cookbook. Requests are spaced out: it's a shared service.
 */
const SEARCH = 'https://openlibrary.org/search.json';
const COVERS = 'https://covers.openlibrary.org/b/id';
const USER_AGENT = 'Kage/0.1 (https://github.com/Pacific-White-Knight/kage)';
const GAP_MS = 1000;

const logger = new Logger('OpenLibrary');
let queue: Promise<unknown> = Promise.resolve();

/** Runs `task` after the previous request plus a pause. */
const spaced = <T>(task: () => Promise<T>): Promise<T> => {
  const run = queue.then(task, task);
  queue = run.then(
    () => new Promise((resolve) => setTimeout(resolve, GAP_MS)),
    () => new Promise((resolve) => setTimeout(resolve, GAP_MS)),
  );
  return run;
};

interface ISearchDoc {
  title?: string;
  author_name?: string[];
  cover_i?: number;
}

/** "Found nothing" (null) vs "couldn't ask" (throws), so a network error is retried next scan. */
export const openLibraryCover = async (title: string, author: string | null): Promise<Buffer | null> => {
  const params = new URLSearchParams({ title, limit: '10', fields: 'title,author_name,cover_i' });
  if (author) params.set('author', author);
  const res = await spaced(() => fetch(`${SEARCH}?${params}`, { headers: { 'User-Agent': USER_AGENT } }));
  if (!res.ok) throw new Error(`Open Library search: HTTP ${res.status}`);
  const body = (await res.json()) as { docs?: ISearchDoc[] };
  const key = nameKey(title);
  const exact = (body.docs || []).filter((doc) => {
    if (!doc.title || !doc.cover_i) return false;
    // "I Can't Make This Up: Life Lessons" matches the folder "I Can't Make This Up Life Lessons",
    // and a subtitle after ':' is allowed ("Trejo: My Life of Crime…" for "Trejo").
    return nameKey(doc.title) === key || nameKey(doc.title.split(':')[0]) === key;
  });
  if (!exact.length) return null;
  // Same-titled spin-offs (a DK guide, a soundtrack, a poster book) share the title: take the book
  // by the author most of the results are by (the real book has many editions). A tie: no cover.
  const authorOf = (doc: ISearchDoc) => nameKey(doc.author_name?.[0] || '');
  const counts = new Map<string, number>();
  for (const doc of body.docs || []) counts.set(authorOf(doc), (counts.get(authorOf(doc)) || 0) + 1);
  const ranked = [...new Set(exact.map(authorOf))].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0));
  if (ranked.length > 1 && counts.get(ranked[0]) === counts.get(ranked[1])) {
    logger.log(`"${title}": books by ${ranked.length} authors, none clearly the one, no cover picked`);
    return null;
  }
  const coverId = exact.find((doc) => authorOf(doc) === ranked[0])?.cover_i;
  if (!coverId) return null;
  const image = await spaced(() => fetch(`${COVERS}/${coverId}-L.jpg?default=false`, { headers: { 'User-Agent': USER_AGENT } }));
  if (image.status === 404) return null;
  if (!image.ok) throw new Error(`Open Library cover: HTTP ${image.status}`);
  const buffer = Buffer.from(await image.arrayBuffer());
  return buffer.length > 1000 ? buffer : null;
};
