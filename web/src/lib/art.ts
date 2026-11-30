/**
 * Our cached artwork at the size it's shown: `/api/images/...` gets `w=` (CSS width × screen
 * density, snapped to the server's ladder in server/src/library/image-resize.ts) and `f=webp`.
 * The server makes each size once and keeps it, so a 180 px poster card loads a ~20 KB WebP
 * instead of the full JPEG. Other URLs (TMDB search results etc.) are returned unchanged.
 */
const WIDTHS = [96, 160, 240, 320, 480, 640, 960, 1280, 1920, 2560];

export const artSized = <T extends string | null | undefined>(url: T, cssWidth: number): T => {
  if (!url || !url.startsWith('/api/images/')) return url;
  const density = Math.min(3, Math.max(1, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));
  const wanted = Math.ceil(cssWidth * density);
  const width = WIDTHS.find((w) => w >= wanted) ?? WIDTHS[WIDTHS.length - 1];
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}&f=webp` as T;
};
