import type { CSSProperties } from 'react';
import { api } from '../app/session';

/** Artwork: server images at a size, and the design's tinted placeholders while they load or when there's none. */

/** A stable hue (0–360) for a title, so its placeholder keeps its colour. */
export const hueOf = (text: string) => {
  let h = 7;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 100003;
  return h % 360;
};

/** The design's poster / tile gradient. */
export const tint = (seed: string | number, a = 0.45, b = 0.22) => {
  const h = typeof seed === 'number' ? seed : hueOf(seed);
  return `linear-gradient(160deg,oklch(${a} 0.07 ${h}),oklch(${b} 0.04 ${h + 30}))`;
};

/** Page backdrop glow behind a hero. */
export const glow = (seed: string | number, at = '72% 30%') => {
  const h = typeof seed === 'number' ? seed : hueOf(seed);
  return `radial-gradient(110% 90% at ${at},oklch(0.44 0.07 ${h}) 0%,oklch(0.22 0.04 ${h + 20}) 55%,#0B0B0D 100%)`;
};

/** A server image at about `width` stage pixels (the server snaps to its size ladder); other sites' images as they are. */
export const img = (path: string | null | undefined, width: number) => {
  if (!path) return null;
  if (/^https?:\/\//i.test(path) && !path.startsWith(window.location.origin)) return path;
  return api.imageUrl(path, width);
};

/**
 * Fades a picture into the page: each gradient's alpha is how much shows, and the gradients
 * multiply. Used instead of a dark layer on top, whose edges, once scaled, let a hairline through.
 */
export const fade = (gradients: string[]): CSSProperties => {
  const image = gradients.join(',');
  const composite = gradients.map(() => 'intersect').join(',');
  return { maskImage: image, WebkitMaskImage: image, maskComposite: composite, WebkitMaskComposite: gradients.map(() => 'source-in').join(',') } as CSSProperties;
};
