// Run with `npm test -w server`. Numbers from TNG season 3 (episode files ~2731 s long).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { creditsLookShort, creditsStartWithDark, creditsUsualSeconds } from '../src/tasks/credits-extend.ts';

const GAP = 1.5;
// Audio credits of E1–E8: E4's theme is its own edit, only its last 18 s match the season.
const seasonLengths = [51.4, 51.1, 51.4, 18.1, 52.1, 50.4, 51.5, 52.6];
const usual = creditsUsualSeconds(seasonLengths) as number;

describe('credits from a dark roll', () => {
  it('the season usual length ignores the odd one out', () => {
    assert.ok(usual > 50 && usual < 52);
    assert.equal(creditsUsualSeconds([51, 0, 0]), null);
  });

  it('only short audio credits are checked', () => {
    assert.ok(creditsLookShort({ start: 2713.6, end: 2731.7 }, usual));
    assert.ok(!creditsLookShort({ start: 2679.3, end: 2730.7 }, usual));
    assert.ok(!creditsLookShort({ start: 2713.6, end: 2731.7 }, null));
  });

  it('TNG 3x04: the dark roll that holds the matched music is the real start', () => {
    const start = creditsStartWithDark({ start: 2713.6, end: 2731.7 }, { start: 2664.4, end: 2720.1 }, 2731.7, usual, GAP);
    assert.equal(start, 2664.4);
  });

  it('a dark run that ends before the matched music is something else', () => {
    assert.equal(creditsStartWithDark({ start: 2713.6, end: 2731.7 }, { start: 2600, end: 2705 }, 2731.7, usual, GAP), null);
  });

  it('a dark last scene running into the credits does not swallow the ending', () => {
    // Dark from 2600 s: 132 s of "credits" against a usual 51 s.
    assert.equal(creditsStartWithDark({ start: 2713.6, end: 2731.7 }, { start: 2600, end: 2725 }, 2731.7, usual, GAP), null);
  });

  it('never moves the start later, and no run means no change', () => {
    assert.equal(creditsStartWithDark({ start: 2713.6, end: 2731.7 }, { start: 2715, end: 2731 }, 2731.7, usual, GAP), null);
    assert.equal(creditsStartWithDark({ start: 2713.6, end: 2731.7 }, null, 2731.7, usual, GAP), null);
  });
});
