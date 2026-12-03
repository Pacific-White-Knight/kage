// Run with `npm test -w server` (Node runs TypeScript directly).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  airingFieldsFromRaw, airingFieldsJson, airingLabel, airingPick, localDateIso,
} from '../src/library/airing.ts';

const TODAY = '2026-12-02';
const episode = (airDate: string, season: number, episodeNumber: number, title = 'Episode') => ({
  air_date: airDate, season_number: season, episode_number: episodeNumber, name: title,
});

describe('airingFieldsFromRaw', () => {
  it('reads the next and last episodes TMDB puts on a show', () => {
    const fields = airingFieldsFromRaw({
      next_episode_to_air: episode('2026-12-05', 3, 5, 'The Next One'),
      last_episode_to_air: episode('2026-11-28', 3, 4, 'The Last One'),
    });
    assert.deepEqual(fields.next, { airDate: '2026-12-05', season: 3, episode: 5, title: 'The Next One' });
    assert.equal(fields.last?.title, 'The Last One');
  });

  it('drops an episode with no air date', () => {
    const fields = airingFieldsFromRaw({ next_episode_to_air: { season_number: 1, episode_number: 2, name: 'Soon' } });
    assert.equal(fields.next, null);
  });

  it('stores nothing when TMDB has neither episode', () => {
    assert.equal(airingFieldsJson(JSON.stringify({ status: 'Ended' })), null);
  });
});

describe('airingPick', () => {
  const fields = airingFieldsFromRaw({
    last_episode_to_air: episode('2026-12-01', 2, 4, 'Yesterday'),
    next_episode_to_air: episode('2026-12-08', 2, 5, 'Next week'),
  });

  it('picks the date closest to today when the file is not in the library', () => {
    const pick = airingPick(fields, TODAY, () => false);
    assert.equal(pick?.episode, 4);
    assert.equal(pick?.days, -1);
  });

  it('moves on to the upcoming episode once yesterday is in the library', () => {
    const pick = airingPick(fields, TODAY, (season, episodeNumber) => season === 2 && episodeNumber === 4);
    assert.equal(pick?.episode, 5);
    assert.equal(airingLabel(pick!.airDate, TODAY), 'Tue, Dec 8');
  });

  it('skips a show whose only episode this week is already in the library', () => {
    assert.equal(airingPick(fields, TODAY, () => true), null);
  });

  it('leaves out an episode that aired more than a week ago', () => {
    const old = airingFieldsFromRaw({ last_episode_to_air: episode('2026-11-01', 1, 1) });
    assert.equal(airingPick(old, TODAY, () => false), null);
  });
});

describe('airingLabel', () => {
  it('names today, tomorrow and yesterday', () => {
    assert.equal(airingLabel('2026-12-02', TODAY), 'Today');
    assert.equal(airingLabel('2026-12-03', TODAY), 'Tomorrow');
    assert.equal(airingLabel('2026-12-01', TODAY), 'Yesterday');
  });

  it('uses the server calendar day', () => {
    assert.equal(localDateIso(new Date(2026, 11, 2, 23, 30)), '2026-12-02');
  });
});
