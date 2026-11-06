export const FINGERPRINT_POINT_SECONDS = 0.1238;
const MAX_HAMMING = 2;
const MAX_INDEX_HITS = 8;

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

const longestAlignedRun = (a: Uint32Array, b: Uint32Array, shift: number): IFingerprintMatch => {
  let best: IFingerprintMatch = { aStart: 0, bStart: 0, length: 0 };
  let run = 0;
  let runStartA = 0;
  const aOffset = Math.max(0, -shift);
  const bOffset = Math.max(0, shift);
  const len = Math.min(a.length - aOffset, b.length - bOffset);
  for (let i = 0; i < len; i += 1) {
    if (hamming(a[aOffset + i], b[bOffset + i]) <= MAX_HAMMING) {
      if (run === 0) runStartA = aOffset + i;
      run += 1;
      if (run > best.length) {
        best = { aStart: runStartA, bStart: runStartA + shift, length: run };
      }
    } else {
      run = 0;
    }
  }
  return best;
};

export const bestFingerprintMatch = (a: Uint32Array, b: Uint32Array): IFingerprintMatch => {
  const index = new Map<number, number[]>();
  for (let i = 0; i < a.length; i += 1) {
    const list = index.get(a[i]);
    if (list) {
      if (list.length < MAX_INDEX_HITS) list.push(i);
    } else {
      index.set(a[i], [i]);
    }
  }
  const shifts = new Set<number>();
  for (let j = 0; j < b.length; j += 1) {
    const hits = index.get(b[j]);
    if (!hits) continue;
    for (const i of hits) shifts.add(j - i);
  }
  let best: IFingerprintMatch = { aStart: 0, bStart: 0, length: 0 };
  for (const shift of shifts) {
    const run = longestAlignedRun(a, b, shift);
    if (run.length > best.length) best = run;
  }
  return best;
};

const median = (values: number[]) => {
  const sorted = values.slice().sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
};

export const majoritySpan = (
  fingerprints: Array<Uint32Array | null>,
  index: number,
  minSeconds: number,
  maxSeconds: number,
): { start: number; end: number } | null => {
  const mine = fingerprints[index];
  if (!mine || mine.length < 2) return null;
  const votes: Array<{ start: number; end: number }> = [];
  for (let other = 0; other < fingerprints.length; other += 1) {
    if (other === index) continue;
    const theirs = fingerprints[other];
    if (!theirs || theirs.length < 2) continue;
    const match = bestFingerprintMatch(mine, theirs);
    const duration = match.length * FINGERPRINT_POINT_SECONDS;
    if (duration < minSeconds || duration > maxSeconds) continue;
    votes.push({
      start: match.aStart * FINGERPRINT_POINT_SECONDS,
      end: (match.aStart + match.length) * FINGERPRINT_POINT_SECONDS,
    });
  }
  if (votes.length + 1 <= fingerprints.length / 2) return null;
  return { start: median(votes.map((vote) => vote.start)), end: median(votes.map((vote) => vote.end)) };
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
