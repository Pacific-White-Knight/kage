/**
 * The web fonts (Google Fonts, display=swap in index.html), fetched while the boot screen shows.
 *
 * Without this a hard reload draws pages in the fallback font and re-flows them when the fonts
 * arrive: the hero's title and synopsis change height and every row below moves. The boot screen
 * has no text in these fonts, so the browser wouldn't fetch them on its own until the page renders.
 */
const FACES = [
  '500 16px "Bricolage Grotesque"',
  '700 16px "Bricolage Grotesque"',
  '400 16px Geist',
  '500 16px Geist',
  '600 16px Geist',
  '400 16px "Geist Mono"',
  '500 16px "Geist Mono"',
];

/** Never hold the app back longer than this (slow or no internet: Google Fonts is remote). */
const WAIT_MS = 2500;

const load = (): Promise<void> => {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts?.load) return Promise.resolve();
  const all = Promise.all(FACES.map((face) => fonts.load(face).catch(() => []))).then(() => undefined);
  return Promise.race([all, new Promise<void>((resolve) => { window.setTimeout(resolve, WAIT_MS); })]);
};

/** Started once, when the app's code loads, so it runs alongside sign-in. */
export const fontsReady = load();
