export const FINGERPRINT_POINT_SECONDS = 0.1238;
// Same audio from two different encodes routinely differs by a few bits per 32-bit point,
// and single points drop out. These tolerances match what Jellyfin's Intro Skipper uses.
const MAX_BIT_DIFF = 6;
const MAX_GAP_SECONDS = 3.5;
// Larger seasons compare each episode only against its nearest neighbours to bound CPU.
const MAX_NEIGHBOURS = 8;

export const popcount = (value: number) => {
  let n = value >>> 0;
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

export const hamming = (a: number, b: number) => popcount((a ^ b) >>> 0);

export interface IFingerprintMatch {
  aStart: number;
  bStart: number;
  length: number;
}

/**
 * Longest stretch of shared audio between two fingerprints. Every alignment is tried
 * (exact-hash shift discovery misses too many real matches); within an alignment, points
 * within MAX_BIT_DIFF bits count as matching and gaps up to MAX_GAP_SECONDS are bridged.
 */
export const bestFingerprintMatch = (a: Uint32Array, b: Uint32Array): IFingerprintMatch => {
  const gap = Math.round(MAX_GAP_SECONDS / FINGERPRINT_POINT_SECONDS);
  let best: IFingerprintMatch = { aStart: 0, bStart: 0, length: 0 };
  for (let shift = -(a.length - 1); shift < b.length; shift += 1) {
    const aOffset = Math.max(0, -shift);
    const bOffset = Math.max(0, shift);
    const len = Math.min(a.length - aOffset, b.length - bOffset);
    if (len <= best.length) continue;
    let start = -1;
    let last = -1;
    for (let i = 0; i < len; i += 1) {
      if (hamming(a[aOffset + i], b[bOffset + i]) > MAX_BIT_DIFF) continue;
      if (start < 0 || i - last > gap) start = i;
      last = i;
      const length = last - start + 1;
      if (length > best.length) best = { aStart: aOffset + start, bStart: bOffset + start, length };
    }
  }
  return best;
};

const median = (values: number[]) => {
  const sorted = values.slice().sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
};

export type FingerprintMatches = Map<string, IFingerprintMatch>;

const pairKey = (i: number, j: number) => `${i}:${j}`;

const neighbours = (count: number, i: number, j: number) => (
  count - 1 <= MAX_NEIGHBOURS || Math.abs(i - j) <= MAX_NEIGHBOURS / 2
);

/** Compares each pair of fingerprints once, yielding to the event loop between pairs. */
export const seasonMatches = async (fingerprints: Array<Uint32Array | null>): Promise<FingerprintMatches> => {
  const out: FingerprintMatches = new Map();
  for (let i = 0; i < fingerprints.length; i += 1) {
    const a = fingerprints[i];
    if (!a || a.length < 2) continue;
    for (let j = i + 1; j < fingerprints.length; j += 1) {
      const b = fingerprints[j];
      if (!b || b.length < 2 || !neighbours(fingerprints.length, i, j)) continue;
      out.set(pairKey(i, j), bestFingerprintMatch(a, b));
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return out;
};

const matchFor = (matches: FingerprintMatches, index: number, other: number): IFingerprintMatch | null => {
  if (index < other) return matches.get(pairKey(index, other)) || null;
  const swapped = matches.get(pairKey(other, index));
  return swapped ? { aStart: swapped.bStart, bStart: swapped.aStart, length: swapped.length } : null;
};

export interface IShortSpanRule {
  /** Spans shorter than this must pass the stricter checks below. */
  belowSeconds: number;
  /** Fraction of compared episodes that must agree. */
  fraction: number;
  /** Agreeing episodes must place the span within this many seconds of the median start. */
  maxStartSpread: number;
}

/**
 * Span of `index`'s fingerprint that a majority of the compared episodes share.
 * Returned in seconds relative to the start of that fingerprint. Short spans (a title card,
 * but also a logo sting) need a stronger, positionally consistent agreement via `shortRule`.
 */
export const majoritySpan = (
  fingerprints: Array<Uint32Array | null>,
  matches: FingerprintMatches,
  index: number,
  minSeconds: number,
  maxSeconds: number,
  shortRule?: IShortSpanRule,
): { start: number; end: number; votes: number; compared: number } | null => {
  const votes: Array<{ start: number; end: number }> = [];
  let compared = 0;
  for (let other = 0; other < fingerprints.length; other += 1) {
    if (other === index) continue;
    const match = matchFor(matches, index, other);
    if (!match) continue;
    compared += 1;
    const duration = match.length * FINGERPRINT_POINT_SECONDS;
    if (duration < minSeconds || duration > maxSeconds) continue;
    votes.push({
      start: match.aStart * FINGERPRINT_POINT_SECONDS,
      end: (match.aStart + match.length) * FINGERPRINT_POINT_SECONDS,
    });
  }
  if (!compared || votes.length * 2 <= compared) return null;
  const start = median(votes.map((vote) => vote.start));
  const end = median(votes.map((vote) => vote.end));
  if (!shortRule || end - start >= shortRule.belowSeconds) {
    return { start, end, votes: votes.length, compared };
  }
  const agreeing = votes.filter((vote) => Math.abs(vote.start - start) <= shortRule.maxStartSpread);
  if (agreeing.length < Math.ceil(compared * shortRule.fraction)) return null;
  return {
    start: median(agreeing.map((vote) => vote.start)),
    end: median(agreeing.map((vote) => vote.end)),
    votes: agreeing.length,
    compared,
  };
};

export const fingerprintFromBuffer = (raw: Buffer) => {
  const count = Math.floor(raw.length / 4);
  if (count < 8) return null;
  const points = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) points[i] = raw.readUInt32LE(i * 4);
  return points;
};

export const fingerprintToJson = (points: Uint32Array) => Array.from(points);

export const fingerprintFromJson = (values: number[]) => {
  if (!Array.isArray(values) || values.length < 8) return null;
  return Uint32Array.from(values);
};
