/**
 * The design's placeholder art: `linear-gradient(155deg, oklch(l+.1 c h), oklch(l-.12 c*.7 h+25))`.
 * Used for playlists, stations, mixes, genres and artist avatars (and albums without a cover).
 */

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** OKLCH → sRGB hex (Björn Ottosson's OKLab matrices). */
export const oklch = (l: number, c: number, h: number): string => {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3;
  const M = m_ ** 3;
  const S = s_ ** 3;
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  return `#${lin.map((x) => Math.round(clamp01(gamma(x)) * 255).toString(16).padStart(2, '0')).join('')}`;
};

export interface ITone {
  colors: [string, string];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** 155deg in CSS points down and slightly right. */
const START = { x: 0.29, y: 0.05 };
const END = { x: 0.71, y: 0.95 };

export const tone = (hue: number, l = 0.36, c = 0.08): ITone => ({
  colors: [oklch(l + 0.1, c, hue), oklch(l - 0.12, c * 0.7, hue + 25)],
  start: START,
  end: END,
});

/** A stable hue for anything without one (album/artist/playlist id or name). */
export const hueFor = (seed: string): number => {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(hash) % 360;
};

/** Initials for an artist avatar: first letters of the first two words that start with a letter. */
export const initials = (name: string): string => name
  .split(/\s+/)
  .filter((word) => /^\p{L}/u.test(word))
  .slice(0, 2)
  .map((word) => word[0])
  .join('')
  .toUpperCase() || name.slice(0, 1).toUpperCase();

/** #rrggbb + alpha (0–1) → #rrggbbaa. */
export const withAlpha = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(clamp01(alpha) * 255).toString(16).padStart(2, '0')}`;
