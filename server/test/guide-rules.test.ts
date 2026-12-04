import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { episodeCode, guideTidy, sameAsChannel, textClean, textKey } from '../src/livetv/guide-rules.ts';
import type { IGuideRaw } from '../src/livetv/guide-rules.ts';

const MIN = 60_000;
let clock = 0;
/** Back-to-back programs, 30 minutes each unless said otherwise. */
const run = (...items: Array<Partial<IGuideRaw> & { title: string; minutes?: number }>): IGuideRaw[] => {
  clock = 0;
  return items.map(({ minutes = 30, ...item }) => {
    const start = clock;
    clock += minutes * MIN;
    return { start, stop: clock, subtitle: null, desc: null, category: null, image: null, episode: null, ...item };
  });
};
const cells = (channel: string, programs: IGuideRaw[]) => guideTidy(channel, programs).map((p) => [p.headline, p.secondary, p.muted]);

describe('guide text', () => {
  it('cleans separators and compares any script', () => {
    assert.equal(textClean('  All Goals ----- FIFA  Women '), 'All Goals – FIFA Women');
    assert.equal(textClean('Camping World Stadium -- Orlando'), 'Camping World Stadium – Orlando');
    assert.equal(textKey('Friend or Foe ?'), textKey('Friend or Foe?'));
    assert.equal(textKey('Pandémie'), 'pandemie');
    assert.equal(textKey('東京ニュース'), '東京ニュース');
  });

  it('reads episode codes', () => {
    assert.equal(episodeCode('S09E004'), 'S9E4');
    assert.equal(episodeCode('S9 E4'), 'S9E4');
    assert.equal(episodeCode(null), '');
  });

  it('knows titles that only name the channel', () => {
    assert.ok(sameAsChannel('Global News', 'Global News Toronto'));
    assert.ok(sameAsChannel('The Walking Dead', 'The Walking Dead Universe'));
    assert.ok(sameAsChannel('Stargate', 'Stargate by MGM'));
    assert.ok(sameAsChannel('Unsolved Mysteries with Robert Stack', 'Unsolved Mysteries'));
    assert.ok(!sameAsChannel('News', 'CBC News'));
    assert.ok(!sameAsChannel('CBC News: Compass', 'CBC News PEI'));
    assert.ok(!sameAsChannel('Columbo', 'Pluto TV Retro Crime Drama'));
    assert.ok(!sameAsChannel('Country Roads Christmas', 'Pluto TV Christmas'));
    assert.ok(!sameAsChannel('Westerns of the West', 'Pluto TV Westerns'));
    assert.ok(sameAsChannel('Survivorman', 'Survivorman on Plex'));
  });
});

describe('guide cells', () => {
  it('shows the episode when the title is the channel', () => {
    assert.deepEqual(cells('Survivor', run(
      { title: 'Survivor', subtitle: 'Now That\'s a Reward!', episode: 'S09E004' },
      { title: 'Survivor', subtitle: 'Earthquakes and Shake Ups!', episode: 'S09E005' },
    )), [
      ['Now That\'s a Reward!', 'S9E4', false],
      ['Earthquakes and Shake Ups!', 'S9E5', false],
    ]);
  });

  it('keeps the series on a channel of many shows, every time', () => {
    assert.deepEqual(cells('Pluto TV Retro Crime Drama', run(
      { title: 'Columbo', subtitle: 'Murder by the Book', episode: 'S1E2', minutes: 90 },
      { title: 'Columbo', subtitle: 'Any Old Port in a Storm', episode: 'S3E2', minutes: 90 },
    )), [
      ['Columbo', 'S1E2 · Murder by the Book', false],
      ['Columbo', 'S3E2 · Any Old Port in a Storm', false],
    ]);
  });

  it('merges a channel that repeats itself into one muted block', () => {
    const tidy = guideTidy('Global News Toronto', run(
      { title: 'Global News Toronto', desc: 'Local news.' },
      { title: 'Global News Toronto', desc: 'Local news.' },
      { title: 'Global News Toronto' },
    ));
    assert.equal(tidy.length, 1);
    assert.deepEqual([tidy[0].headline, tidy[0].secondary, tidy[0].muted, tidy[0].start, tidy[0].stop], ['Global News Toronto', null, true, 0, 90 * MIN]);
  });

  it('merges repeats of a show with no episode info, but not episodes', () => {
    assert.equal(guideTidy('CBC News PEI', run({ title: 'CBC News: Compass' }, { title: 'CBC News: Compass' })).length, 1);
    // The same episode again and again (Pluto's Advent Calendar).
    assert.equal(guideTidy('Pluto TV Advent Calendar', run(
      { title: 'Pluto TV Advent Calendar', episode: 'S1E5' },
      { title: 'Pluto TV Advent Calendar', episode: 'S1E5' },
    )).length, 1);
    assert.equal(guideTidy('NCIS', run(
      { title: 'NCIS', subtitle: 'Whiskey Tango Foxtrot', episode: 'S11E01' },
      { title: 'NCIS', subtitle: 'Past, Present And Future', episode: 'S11E02' },
    )).length, 2);
  });

  it('splits Plex "Series - Episode" titles', () => {
    assert.deepEqual(cells('Property Brothers Channel', run(
      { title: 'Property Brothers - Javier & Carolyn' },
      { title: 'Property Brothers - Chase & Jessica' },
    )), [['Javier & Carolyn', null, false], ['Chase & Jessica', null, false]]);
    // A one-off dash in a film title stays.
    assert.deepEqual(cells('Pluto TV Action Movies', run({ title: 'Mission - Impossible', minutes: 110 })), [['Mission - Impossible', null, false]]);
  });

  it('treats "Episode N" as a number, not a name', () => {
    assert.deepEqual(cells('Unsolved Mysteries', run({ title: 'Unsolved Mysteries with Robert Stack', subtitle: 'Episode 16', episode: 'S05E16' })), [
      ['Unsolved Mysteries with Robert Stack', 'S5E16', false],
    ]);
    assert.deepEqual(cells('FailArmy', run({ title: 'Best Fails of the Month', subtitle: 'Episode 5' })), [['Best Fails of the Month', 'E5', false]]);
    // Plex's American Pickers: the title is only a number.
    assert.deepEqual(cells('American Pickers Channel', run({ title: 'Episode 198', minutes: 53 })), [['Episode 198', null, true]]);
  });

  it('drops an episode name that repeats the title or the channel', () => {
    assert.deepEqual(cells('Game Show Central', run({ title: 'Friend or Foe?', subtitle: 'Friend or Foe ?', episode: 'S01E03' })), [['Friend or Foe?', 'S1E3', false]]);
    assert.deepEqual(cells('Comedy Central Animation', run({ title: 'Daria', subtitle: 'Daria!', episode: 'S03E307' })), [['Daria', 'S3E307', false]]);
  });

  it('takes the episode name out of a title that repeats it', () => {
    assert.deepEqual(cells('South Park En Français', run({ title: 'South Park: Pandémie 2 - La Terreur', subtitle: 'Pandémie 2 - La Terreur', episode: 'S12E1211' })), [
      ['Pandémie 2 - La Terreur', 'S12E1211', false],
    ]);
  });

  it('keeps names in other scripts', () => {
    assert.deepEqual(cells('Anime Channel', run({ title: '進撃の巨人', subtitle: '二千年後の君へ', episode: 'S1E1' })), [['進撃の巨人', 'S1E1 · 二千年後の君へ', false]]);
  });

  it('shows the series with its code when the episode has no name', () => {
    assert.deepEqual(cells('MTV Classic', run({ title: '90s Hits', subtitle: 'Episode 13', episode: 'S01E13', minutes: 12 })), [['90s Hits', 'S1E13', false]]);
  });

  it('drops a description that only repeats the title', () => {
    assert.equal(guideTidy('The Weather Network', run({ title: 'Winter Forecast', desc: 'Winter Forecast' }))[0].desc, null);
  });
});
