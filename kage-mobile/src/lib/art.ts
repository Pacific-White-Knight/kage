import { oklch } from './tone';

/**
 * KageMobile's placeholder art (KageMobile.dc.html):
 * - `tone(h, l, c)`: linear-gradient(160deg, oklch(l+.08 c h), oklch(l-.1 c*.7 h+20)) for posters, stills, cast and genre tiles;
 * - `bd(h)`: the radial backdrop behind a title with no backdrop image.
 */
export interface IToneArt {
  colors: [string, string];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** 160deg in CSS: down and a little to the right. */
const START = { x: 0.33, y: 0.03 };
const END = { x: 0.67, y: 0.97 };

export const toneArt = (hue: number, l = 0.34, c = 0.06): IToneArt => ({
  colors: [oklch(l + 0.08, c, hue), oklch(l - 0.1, c * 0.7, hue + 20)],
  start: START,
  end: END,
});

/** CSS for View `backgroundImage` (React Native parses radial gradients itself). */
export const backdropCss = (hue: number) =>
  `radial-gradient(120% 100% at 75% 30%, ${oklch(0.5, 0.07, hue)} 0%, ${oklch(0.26, 0.04, hue + 15)} 55%, #0B0B0D 100%)`;

/** The design's cast placeholders: tone(30 + i*40, .36, .03). */
export const castTone = (index: number) => toneArt(30 + index * 40, 0.36, 0.03);
