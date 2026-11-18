// Run with `npm test -w server` (Node 24 runs TypeScript directly).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectionOrder, relatedFieldsFromRaw, relatedFieldsJson, relatedFieldsParse, relatedRank,
} from '../src/library/related.ts';
import type { IRelatedItem } from '../src/library/related.ts';

const kw = (id: number, name: string) => ({ id, name });
const item = (id: string, extra: Partial<IRelatedItem> = {}): IRelatedItem => ({
  id,
  tmdbId: null,
  title: id,
  score: null,
  genres: [],
  directors: [],
  related: { collection: null, recs: [], keywords: [], fetched: true },
  ...extra,
});

describe('relatedFieldsFromRaw', () => {
  it('reads collection, recommendations and movie keywords', () => {
    const fields = relatedFieldsFromRaw({
      belongs_to_collection: { id: 119, name: 'The Lord of the Rings Collection' },
      keywords: { keywords: [kw(1, 'elves'), { id: 'x', name: 'bad' }] },
      recommendations: { results: [{ id: 121, title: 'The Two Towers' }, { id: 122 }] },
    });
    assert.deepEqual(fields, {
      collection: { id: 119, name: 'The Lord of the Rings Collection' },
      recs: [121, 122],
      keywords: [kw(1, 'elves')],
      fetched: true,
    });
  });

  it('reads show keywords (results)', () => {
    const fields = relatedFieldsFromRaw({ keywords: { results: [kw(5, 'office')] }, recommendations: { results: [] } });
    assert.deepEqual(fields.keywords, [kw(5, 'office')]);
    assert.equal(fields.fetched, true);
  });

  it('keeps fetched extras when the stored detail predates them', () => {
    const previous = relatedFieldsJson(null, JSON.stringify({ collection: null, recs: [9], keywords: [kw(2, 'desert')], fetched: true }));
    const json = relatedFieldsJson(JSON.stringify({ belongs_to_collection: { id: 7, name: 'Dune Collection' } }), previous);
    assert.deepEqual(relatedFieldsParse(json), {
      collection: { id: 7, name: 'Dune Collection' },
      recs: [9],
      keywords: [kw(2, 'desert')],
      fetched: true,
    });
  });

  it('is unfetched for an old detail with nothing stored', () => {
    assert.equal(relatedFieldsParse(relatedFieldsJson(JSON.stringify({ title: 'x' }), null)).fetched, false);
    assert.equal(relatedFieldsParse('not json').fetched, false);
  });
});

describe('relatedRank', () => {
  const desert = kw(10, 'desert');
  const epic = kw(11, 'epic');
  const city = kw(12, 'new york city, new york');
  const mood = kw(13, 'intense');
  const decade = kw(14, '2020s');
  const items = [
    item('dune2', { tmdbId: 2, genres: ['Sci-Fi', 'Adventure'], directors: ['Villeneuve'], related: { collection: { id: 1, name: 'Dune' }, recs: [30, 99], keywords: [desert, epic, city, mood, decade], fetched: true } }),
    item('dune1', { tmdbId: 1, genres: ['Sci-Fi'], directors: ['Villeneuve'], related: { collection: { id: 1, name: 'Dune' }, recs: [], keywords: [desert], fetched: true } }),
    item('br2049', { tmdbId: 30, genres: ['Sci-Fi'], score: 7.5 }),
    item('arrival', { tmdbId: 31, genres: ['Drama'], directors: ['Villeneuve'] }),
    item('lawrence', { tmdbId: 32, genres: ['History', 'Adventure'], related: { collection: null, recs: [], keywords: [desert, epic], fetched: true } }),
    item('martian', { tmdbId: 33, genres: ['Sci-Fi', 'Adventure'], score: 7.7 }),
    item('elf', { tmdbId: 34, genres: ['Sci-Fi', 'Adventure'], score: 6.1 }),
    item('starwars', { tmdbId: 35, genres: ['Fantasy'], related: { collection: null, recs: [2], keywords: [], fetched: true } }),
    item('nyc', { tmdbId: 36, genres: ['Adventure'], related: { collection: null, recs: [], keywords: [city], fetched: true } }),
    item('moody', { tmdbId: 38, genres: ['Romance'], related: { collection: null, recs: [], keywords: [mood, decade], fetched: true } }),
    item('slasher', { tmdbId: 39, genres: ['Horror'], related: { collection: null, recs: [], keywords: [desert], fetched: true } }),
    item('romcom', { tmdbId: 37, genres: ['Romance'] }),
  ];

  it('orders recommended, same director, keywords, then genres; drops excluded and unrelated', () => {
    const picks = relatedRank(items, 'dune2', 12, new Set(['dune1']));
    assert.deepEqual(picks.map((pick) => pick.id), ['br2049', 'starwars', 'arrival', 'lawrence', 'nyc', 'martian', 'elf']);
    assert.deepEqual(picks.map((pick) => pick.reason), [
      // "epic" is on fewer films than "desert", so it names the link first.
      'Recommended', 'Recommended', 'Same director', 'Epic · Desert', 'New York City', 'Sci-Fi · Adventure', 'Sci-Fi · Adventure',
    ]);
  });

  it('ignores mood and decade tags, and keywords without a shared genre', () => {
    const ids = relatedRank(items, 'dune2', 12).map((pick) => pick.id);
    assert.ok(!ids.includes('moody'));
    assert.ok(!ids.includes('slasher'));
  });

  it('breaks ties on rating', () => {
    const picks = relatedRank(items, 'dune2', 12, new Set(['dune1']));
    assert.ok(picks.findIndex((pick) => pick.id === 'martian') < picks.findIndex((pick) => pick.id === 'elf'));
  });

  it('honours the limit and an unknown id', () => {
    assert.equal(relatedRank(items, 'dune2', 2).length, 2);
    assert.deepEqual(relatedRank(items, 'missing'), []);
  });
});

describe('collectionOrder', () => {
  it('puts films in release order, undated last', () => {
    const rows = [
      { title: 'Part Three', releaseDate: '' },
      { title: 'Part Two', releaseDate: '2024-02-27' },
      { title: 'Dune', releaseDate: '2021-09-15' },
    ];
    assert.deepEqual(collectionOrder(rows).map((row) => row.title), ['Dune', 'Part Two', 'Part Three']);
  });
});
