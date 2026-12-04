import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { conflictsOf, episodeKeyOf, recordingKindGuess } from '../src/livetv/recording-rules.ts';

const MIN = 60_000;
const rec = (id: string, from: number, to: number) => ({ id, start: from * MIN, stop: to * MIN });

describe('recording conflicts', () => {
  it('flags only the moment more than the limit overlap', () => {
    const rows = [rec('a', 0, 60), rec('b', 30, 90), rec('c', 45, 75), rec('d', 120, 150)];
    const out = conflictsOf(rows, 2);
    assert.deepEqual([...out.keys()].sort(), ['a', 'b', 'c']);
    assert.deepEqual(out.get('a'), { count: 3, at: 45 * MIN });
    assert.equal(out.has('d'), false);
  });

  it('back to back is not an overlap', () => {
    assert.equal(conflictsOf([rec('a', 0, 30), rec('b', 30, 60), rec('c', 60, 90)], 1).size, 0);
  });

  it('a chain that never has three at once is fine with a limit of 2', () => {
    // a overlaps b and c, but b and c don't overlap each other.
    assert.equal(conflictsOf([rec('a', 0, 120), rec('b', 10, 50), rec('c', 60, 100)], 2).size, 0);
  });
});

describe('recording kind', () => {
  const p = (over: Partial<Parameters<typeof recordingKindGuess>[0]>) => recordingKindGuess({
    start: 0, stop: 30 * MIN, category: null, episode: null, subtitle: null, ...over,
  });
  it('reads the guide', () => {
    assert.equal(p({ category: 'Movie', stop: 100 * MIN }), 'movie');
    assert.equal(p({ category: 'Series', episode: 'S1 E3' }), 'tv');
    assert.equal(p({ subtitle: 'Deadly Lady' }), 'tv');
    assert.equal(p({ category: 'News', stop: 120 * MIN }), 'other');
    assert.equal(p({ stop: 110 * MIN }), 'movie');
    assert.equal(p({}), 'other');
  });
});

describe('episode keys', () => {
  it('prefers the code, else the name', () => {
    assert.equal(episodeKeyOf({ episode: 'S11 E01', subtitle: 'Whiskey Tango Foxtrot' }), 's11e1');
    assert.equal(episodeKeyOf({ episode: null, subtitle: 'Deadly Lady' }), 'deadlylady');
    assert.equal(episodeKeyOf({ episode: null, subtitle: null }), null);
  });
});
