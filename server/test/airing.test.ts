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

  it('picks the episode that aired this week when its file is not in the library', () => {
    const pick = airingPick(fields, TODAY, () => false);
    assert.equal(pick?.episode, 4);
    assert.equal(pick?.days, -1);
  });

  it('never shows an episode that has not aired yet', () => {
    assert.equal(airingPick(fields, TODAY, (season, episodeNumber) => season === 2 && episodeNumber === 4), null);
    const upcoming = airingFieldsFromRaw({ next_episode_to_air: episode('2026-12-03', 1, 2) });
    assert.equal(airingPick(upcoming, TODAY, () => false), null);
  });

  it('counts a stored "next" episode once its date has passed', () => {
    const stale = airingFieldsFromRaw({
      last_episode_to_air: episode('2026-11-22', 3, 6),
      next_episode_to_air: episode('2026-11-29', 3, 7),
    });
    const pick = airingPick(stale, TODAY, () => false);
    assert.equal(pick?.episode, 7);
    assert.equal(airingLabel(pick!.airDate, TODAY), 'Aired Sun');
  });

  it('keeps an episode for 90 days, then drops it', () => {
    const recent = airingFieldsFromRaw({ last_episode_to_air: episode('2026-09-03', 1, 3) });
    assert.equal(airingPick(recent, TODAY, () => false)?.days, -90);
    const older = airingFieldsFromRaw({ last_episode_to_air: episode('2026-09-02', 1, 3) });
    assert.equal(airingPick(older, TODAY, () => false), null);
  });

  it('skips a show whose new episode is already in the library', () => {
    assert.equal(airingPick(fields, TODAY, () => true), null);
  });
});

describe('airingLabel', () => {
  it('says when the episode aired', () => {
    assert.equal(airingLabel('2026-12-02', TODAY), 'Aired today');
    assert.equal(airingLabel('2026-12-01', TODAY), 'Aired yesterday');
    assert.equal(airingLabel('2026-11-30', TODAY), 'Aired Mon');
    assert.equal(airingLabel('2026-11-25', TODAY), 'Aired last Wed');
    assert.equal(airingLabel('2026-11-12', TODAY), 'Aired Nov 12');
  });

  it('uses the server calendar day', () => {
    assert.equal(localDateIso(new Date(2026, 11, 2, 23, 30)), '2026-12-02');
  });
});
