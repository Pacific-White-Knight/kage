// Run with `npm test -w server` (Node runs TypeScript directly).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  importMatchPick, importTitleKey, libraryTextParse,
} from '../src/providers/library-import.ts';

describe('libraryTextParse', () => {
  it('reads one title per line, with a year and a tv marker', () => {
    const rows = libraryTextParse(`
      # owned
      The Matrix (1999)
      The Office (2005) tv
      Heat
    `);
    assert.deepEqual(rows, [
      { title: 'The Matrix', year: 1999, kind: null },
      { title: 'The Office', year: 2005, kind: 'tv' },
      { title: 'Heat', year: null, kind: null },
    ]);
  });

  it('collapses the same title typed twice', () => {
    const rows = libraryTextParse('The Matrix (1999)\nMatrix (1999)');
    assert.equal(rows.length, 1);
    assert.equal(
      importTitleKey(rows[0]),
      importTitleKey({ title: 'Matrix', year: 1999, kind: null }),
    );
  });

  it('reads a CSV with a title column', () => {
    const rows = libraryTextParse('Title,Year,Type\n"The Matrix",1999,movie\nThe Office,2005,tv\n');
    assert.deepEqual(rows, [
      { title: 'The Matrix', year: 1999, kind: 'movie' },
      { title: 'The Office', year: 2005, kind: 'tv' },
    ]);
  });

  it('reads a JSON list of titles', () => {
    const rows = libraryTextParse(JSON.stringify({
      titles: ['Heat (1995)', { title: 'The Wire', year: 2002, kind: 'tv' }],
    }));
    assert.deepEqual(rows, [
      { title: 'Heat', year: 1995, kind: null },
      { title: 'The Wire', year: 2002, kind: 'tv' },
    ]);
  });

  it('rejects a list that is too long', () => {
    const text = Array.from({ length: 501 }, (_, i) => `Title ${i}`).join('\n');
    assert.throws(() => libraryTextParse(text), /500/);
  });
});

describe('importMatchPick', () => {
  const hits = [
    { id: 1, title: 'The Batman', year: 2022 },
    { id: 2, title: 'Batman', year: 1989 },
    { id: 3, title: 'Heat', year: 1995 },
  ];

  it('picks the film within a year of the one on the line', () => {
    const pick = importMatchPick({ title: 'Batman', year: 2022 }, hits);
    assert.equal(pick?.id, 1);
  });

  it('does not guess a different film when the year is off', () => {
    assert.equal(importMatchPick({ title: 'Batman', year: 1966 }, hits), null);
  });

  it('takes the first exact title when the line has no year', () => {
    const pick = importMatchPick({ title: 'the heat', year: null }, hits);
    assert.equal(pick?.id, 3);
  });
});
