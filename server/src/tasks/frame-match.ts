/**
 * Recaps and previews before an episode's intro, found by matching video frames.
 *
 * A "Previously on…" recap is a montage of clips from earlier episodes; an older show's "tonight
 * on…" preview is a montage of clips from the episode itself. Their audio is usually re-mixed
 * (music, narration), so audio fingerprints miss them, but the pictures are the same: tiny grey
 * thumbnails (dHash) of the opening are looked up among thumbnails sampled through whole
 * episodes. A cold open that is a real story scene matches nothing and gets no skip button.
 *
 * Measured on Magnum P.I. S01E15 (a preview): 53% of the opening's frames matched the episode's
 * own later scenes, 4% matched an unrelated episode (recurring shots, chance).
 */

/** 9x8 grey pixels per frame (ffmpeg scale=9:8,format=gray, raw). */
export const FRAME_THUMB_BYTES = 72;
/** Thumbnails per second through a whole episode, and through the opening being checked. */
export const BODY_FPS = 2;
export const OPENING_FPS = 4;
/** Openings shorter than this before the intro aren't checked; longer ones only their first part. */
export const OPENING_MIN_SECONDS = 15;
export const OPENING_MAX_SECONDS = 180;

// Bits (of 64) two thumbnails may differ by and still be the same picture.
const MAX_DIFF = 8;
// The opening must be mostly clips: this share of its (non-flat) frames must match.
const MIN_COVERAGE = 0.3;
const MIN_SCORED_FRAMES = 20;
const MIN_SPAN_SECONDS = 10;
// Matches further apart than this end the montage (a cold-open scene may follow it).
const MAX_GAP_SECONDS = 8;
// A montage starting this close to the episode start counts as starting at 0.
const SNAP_START_SECONDS = 3;
// A montage ending this close to the intro runs up to it.
const SNAP_INTRO_SECONDS = 5;

export interface IFrameHashes {
  /** Time of frame 0 and frames per second: frame i is at start + i / fps. */
  start: number;
  fps: number;
  hi: Uint32Array;
  lo: Uint32Array;
}

export const popcount = (value: number) => {
  let n = value >>> 0;
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** dHash of each 9x8 thumbnail: 64 bits, one per horizontally adjacent pixel pair. */
export const frameHashes = (raw: Buffer, start: number, fps: number): IFrameHashes => {
  const count = Math.floor(raw.length / FRAME_THUMB_BYTES);
  const hi = new Uint32Array(count);
  const lo = new Uint32Array(count);
  for (let f = 0; f < count; f += 1) {
    const base = f * FRAME_THUMB_BYTES;
    let h = 0;
    let l = 0;
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const bit = raw[base + row * 9 + col] > raw[base + row * 9 + col + 1] ? 1 : 0;
        const k = row * 8 + col;
        if (k < 32) h = (h | (bit << k)) >>> 0;
        else l = (l | (bit << (k - 32))) >>> 0;
      }
    }
    hi[f] = h;
    lo[f] = l;
  }
  return { start, fps, hi, lo };
};

// Black, white or flat frames (fades, title cards) hash to almost all 0s or 1s and match anything.
const isFlat = (hi: number, lo: number) => {
  const ones = popcount(hi) + popcount(lo);
  return ones <= 4 || ones >= 60;
};

export interface IMatchSource {
  hashes: IFrameHashes;
  /** Only frames in [from, to) are looked at (the episode itself: after its opening and intro). */
  from: number;
  to: number;
  /** 'self': this episode (a preview); 'earlier': an earlier episode (a recap). */
  kind: 'self' | 'earlier';
}

export interface IOpeningMatch {
  kind: 'recap' | 'preview';
  start: number;
  end: number;
  /** Share of the opening's frames (up to `end`) that matched, and how many were scored. */
  coverage: number;
  scored: number;
}

/**
 * The montage at the start of `opening` (thumbnails from 0 up to the intro), if most of it is
 * clips from the sources. `introStart` lets a montage that ends just before the intro run up to it.
 */
export const openingMatch = (opening: IFrameHashes, sources: IMatchSource[], introStart: number): IOpeningMatch | null => {
  const step = 1 / opening.fps;
  const matched: Array<{ t: number; kind: 'self' | 'earlier' }> = [];
  const scoredTimes: number[] = [];
  for (let i = 0; i < opening.hi.length; i += 1) {
    const hi = opening.hi[i];
    const lo = opening.lo[i];
    if (isFlat(hi, lo)) continue;
    const t = opening.start + i * step;
    scoredTimes.push(t);
    let best = MAX_DIFF + 1;
    let bestKind: 'self' | 'earlier' | null = null;
    for (const source of sources) {
      const { hashes } = source;
      const first = Math.max(0, Math.ceil((source.from - hashes.start) * hashes.fps));
      const last = Math.min(hashes.hi.length, Math.floor((source.to - hashes.start) * hashes.fps));
      for (let j = first; j < last; j += 1) {
        const d = popcount(hi ^ hashes.hi[j]) + popcount(lo ^ hashes.lo[j]);
        if (d < best && !isFlat(hashes.hi[j], hashes.lo[j])) {
          best = d;
          bestKind = source.kind;
          if (d === 0) break;
        }
      }
    }
    if (bestKind) matched.push({ t, kind: bestKind });
  }
  if (scoredTimes.length < MIN_SCORED_FRAMES || !matched.length) return null;

  // The first cluster of matches: a montage starts near the top and ends at the first long gap.
  const first = matched[0];
  if (first.t > SNAP_START_SECONDS + MAX_GAP_SECONDS) return null;
  let lastIndex = 0;
  for (let k = 1; k < matched.length && matched[k].t - matched[k - 1].t <= MAX_GAP_SECONDS; k += 1) lastIndex = k;
  const cluster = matched.slice(0, lastIndex + 1);
  const start = first.t <= SNAP_START_SECONDS ? 0 : first.t;
  let end = cluster[cluster.length - 1].t + step;
  if (introStart - end <= SNAP_INTRO_SECONDS) end = introStart;
  if (end - start < MIN_SPAN_SECONDS) return null;

  const scored = scoredTimes.filter((t) => t >= start && t < end).length;
  const coverage = scored ? cluster.length / scored : 0;
  if (scored < MIN_SCORED_FRAMES || coverage < MIN_COVERAGE) return null;
  const earlier = cluster.filter((m) => m.kind === 'earlier').length;
  return { kind: earlier > cluster.length - earlier ? 'recap' : 'preview', start, end, coverage, scored };
};
