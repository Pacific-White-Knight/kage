/**
 * Where subtitles go, as mpv's sub-pos (100 = where the subtitle file / mpv puts them; each 1 is
 * 1% of the window height upwards when lower). Two jobs:
 *
 * - "In the black bars": centre the current subtitle in the bottom black bar of a widescreen
 *   film, from the bar's height (mpv osd-dimensions), the subtitle's line count and its style.
 * - While the player's controls show: lift it above them.
 *
 * Measured with mpv on 1280x720 windows (Cars: ASS, 2 lines; Alexander: SRT, 1 line):
 * - ASS sizes scale with the picture height: font px = Fontsize x picture height / PlayResY x
 *   sub-scale; with sub-ass-force-margins the bottom gap is the style's MarginV (same scale,
 *   not sub-scale), inside the picture it's that plus the bar.
 * - Text subtitles (SRT, VTT…) scale with the window: font px = sub-font-size x height / 720 x
 *   sub-scale; bottom gap sub-margin-y (same scale) + ~0.18 font px of outline / descender.
 * - Visible text height: ~0.72 font px for the first line, ~1.1 per extra line.
 * Picture subtitles (Blu-ray PGS) keep the disc's placement (stretched to the window).
 */

const MIN_GAP_PX = 4;

/** Visible height and gap below the current subtitle at sub-pos 100 (window pixels). */
const metrics = ({ osd, lines, style, subScale, inBars }) => {
  const height = osd.h;
  const pictureHeight = Math.max(1, osd.h - osd.mt - osd.mb);
  let fontPx;
  let gap;
  if (style.kind === 'ass') {
    const s = pictureHeight / style.playResY;
    fontPx = style.fontSize * s * subScale;
    gap = style.marginV * s + (inBars ? 0 : osd.mb);
  } else {
    const s = height / 720;
    fontPx = style.fontSize * s * subScale;
    gap = style.marginY * s + 0.18 * fontPx;
  }
  const lineCount = Math.max(1, lines);
  return { block: fontPx * (0.72 + 1.1 * (lineCount - 1)), gap };
};

const posForGap = (osd, from, to) => 100 - ((to - from) / osd.h) * 100;

/**
 * sub-pos for the current subtitle.
 *   osd: mpv osd-dimensions { h, mt, mb }
 *   lines: lines in the current subtitle (sub-text)
 *   style: { kind: 'ass', playResY, fontSize, marginV } | { kind: 'text', fontSize, marginY } | { kind: 'image' }
 *   bars: "In the black bars" is on (and the controls aren't showing)
 *   liftPx: window pixels at the bottom the controls cover (0 = hidden)
 */
const subtitlePos = ({ osd, lines, style, subScale = 1, bars, liftPx = 0 }) => {
  if (!osd || !osd.h || !style || style.kind === 'image') return 100;
  const { block, gap } = metrics({ osd, lines, style, subScale, inBars: bars });
  if (liftPx > 0) {
    // Above the controls, with a little air; never lower than it already is.
    const wanted = liftPx + 8;
    return gap >= wanted ? 100 : posForGap(osd, gap, wanted);
  }
  if (!bars) return 100;
  // Centre in the bar when it fits; a bar too small for the text keeps the normal position.
  if (osd.mb < block + 2 * MIN_GAP_PX) return 100;
  return posForGap(osd, gap, (osd.mb - block) / 2);
};

/**
 * The style a subtitle track's lines are most likely in, from its ASS header
 * (mpv sub-ass-extradata): the biggest bottom-aligned style (Default is often an unused 20pt
 * leftover). null when there's no header (text subtitles mpv styles itself).
 */
const assStyle = (extradata) => {
  if (!extradata || typeof extradata !== 'string') return null;
  const playResY = Number(/^PlayResY:\s*(\d+)/m.exec(extradata)?.[1]) || 288;
  const format = /^\[V4\+? Styles\][\s\S]*?^Format:\s*(.+)$/m.exec(extradata)?.[1]?.split(',').map((f) => f.trim().toLowerCase());
  if (!format) return null;
  const at = (name) => format.indexOf(name);
  let best = null;
  for (const m of extradata.matchAll(/^Style:\s*(.+)$/gm)) {
    const fields = m[1].split(',').map((f) => f.trim());
    const alignment = Number(fields[at('alignment')]);
    const fontSize = Number(fields[at('fontsize')]);
    const marginV = Number(fields[at('marginv')]) || 0;
    if (!fontSize || (alignment && alignment > 3)) continue;  // only bottom-aligned (1–3)
    if (!best || fontSize > best.fontSize) best = { kind: 'ass', playResY, fontSize, marginV };
  }
  return best;
};

module.exports = { subtitlePos, assStyle };
