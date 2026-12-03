import path from 'path';

/** Folders under `<data>/images` that `/api/images/:kind/:id/:file` may serve from. */
export const IMAGE_KINDS: ReadonlySet<string> = new Set([
  'albums', 'audio', 'cast', 'episodes', 'livetv', 'movies', 'music-artists', 'people', 'seasons', 'series', 'tracks',
]);

/** One path segment: letters, digits, `.`, `_`, `-`; must start with a letter or digit (so no `.`/`..`). */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** Windows device names (`NUL`, `CON.jpg`, `COM1`…) open devices, not files. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

const segmentSafe = (value: unknown): value is string => (
  typeof value === 'string' && SEGMENT.test(value) && !value.includes('..') && !WINDOWS_DEVICE.test(value)
);

/**
 * Absolute path of `<root>/<kind>/<id>/<file>`, or null when any part could leave `root`.
 * Route params arrive URL-decoded (`%2F` → `/`, `%5C` → `\`), so they are checked here, after decoding.
 */
export const imagePathResolve = (root: string, kind: unknown, id: unknown, file: unknown): string | null => {
  if (typeof kind !== 'string' || !IMAGE_KINDS.has(kind)) return null;
  if (!segmentSafe(id) || !segmentSafe(file)) return null;
  const base = path.resolve(root);
  const dest = path.resolve(base, kind, id, file);
  if (!dest.startsWith(base + path.sep)) return null;
  return dest;
};
