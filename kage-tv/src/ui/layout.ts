/**
 * Side margin of every page, in stage pixels (the stage is 1920 wide on a TV). The same value is
 * `--pad` in styles.css; `--pad-card` and `--pad-list` are it minus a card's / a list row's own
 * padding, so the image or the text inside lines up with the page's edge.
 */
export const PAD = 56;

/** Card padding (`.card`): grids and rows start this much before PAD. */
const CARD_PAD = 10;
const GAP = 12;

/** Width of a grid cell so `cols` cards fill a 16:9 stage edge to edge (wider stages fit more). */
export const gridCell = (cols: number) => Math.floor((1920 - 2 * (PAD - CARD_PAD) - (cols - 1) * GAP) / cols);
