// Run with `npm test -w server`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { hlsLooksLikePlaylist, hlsRewrite } from '../src/livetv/hls-rewrite.ts';
import { logoProcess } from '../src/livetv/logo-image.ts';
import { m3uParse } from '../src/livetv/m3u.ts';
import { channelNameKey, xmltvChannels, xmltvPrograms, xmltvTime } from '../src/livetv/xmltv.ts';

describe('M3U playlists', () => {
  const text = [
    '#EXTM3U x-tvg-url="https://a.example/guide.xml.gz, https://b.example/guide.xml"',
    '#EXTINF:-1 tvg-id="CBC.ca" tvg-name="CBC" tvg-logo="https://img/cbc.png" tvg-chno="2" group-title="Canada",CBC Toronto, Live',
    'https://cbc.example/master.m3u8',
    '#EXTINF:-1 tvg-id="" group-title="News",News 24',
    '#EXTVLCOPT:http-user-agent=Kage/1',
    '#EXTVLCOPT:http-referrer=https://news.example/',
    'https://news.example/live.m3u8',
    '#EXTINF:-1,Piped',
    'https://piped.example/live.m3u8|User-Agent=Foo%20Bar&Referer=https://piped.example/',
    '#EXTINF:-1,On YouTube',
    'https://www.youtube.com/c/Something/live',
    '#EXTINF:-1,Again',
    'https://cbc.example/master.m3u8',
  ].join('\r\n');
  const playlist = m3uParse(text);

  it('reads the guide addresses of the header', () => {
    assert.deepEqual(playlist.guideUrls, ['https://a.example/guide.xml.gz', 'https://b.example/guide.xml']);
  });

  it('reads attributes, a title with a comma, and VLC / Kodi options', () => {
    assert.equal(playlist.channels.length, 3);
    const [cbc, news, piped] = playlist.channels;
    assert.equal(cbc.name, 'CBC Toronto, Live');
    assert.equal(cbc.tvgId, 'CBC.ca');
    assert.equal(cbc.number, '2');
    assert.equal(cbc.group, 'Canada');
    assert.equal(news.tvgId, null);
    assert.equal(news.userAgent, 'Kage/1');
    assert.equal(news.referrer, 'https://news.example/');
    assert.equal(piped.url, 'https://piped.example/live.m3u8');
    assert.equal(piped.userAgent, 'Foo Bar');
    assert.equal(piped.referrer, 'https://piped.example/');
  });
});

describe('XMLTV guides', () => {
  const text = `<?xml version="1.0"?><tv>
    <channel id="abc"><display-name>Pluto TV Christmas</display-name><icon src="https://img/abc.png"/></channel>
    <programme channel="abc" start="20261203030000 +0000" stop="20261203040000 +0000">
      <title lang="en">Home &amp; Away</title><sub-title>Part 1</sub-title><desc><![CDATA[A <b>tale</b>]]></desc>
      <category>Movies</category><episode-num system="xmltv_ns">1.4.</episode-num>
    </programme>
    <programme channel="abc" start="20261203040000 -0500" stop="20261203050000 -0500"><title>Later</title></programme>
    <programme channel="other" start="20261203030000 +0000" stop="20261203040000 +0000"><title>Elsewhere</title></programme>
  </tv>`;

  it('reads times with their offset', () => {
    assert.equal(xmltvTime('20261203030000 +0000'), Date.UTC(2026, 11, 3, 3));
    assert.equal(xmltvTime('20261203040000 -0500'), Date.UTC(2026, 11, 3, 9));
    assert.ok(Number.isNaN(xmltvTime('soon')));
  });

  it('reads channels and the programs asked for', () => {
    assert.deepEqual(xmltvChannels(text), [{ id: 'abc', names: ['Pluto TV Christmas'], icon: 'https://img/abc.png' }]);
    const programs = xmltvPrograms(text, { channels: new Set(['abc']) });
    assert.equal(programs.length, 2);
    assert.equal(programs[0].title, 'Home & Away');
    assert.equal(programs[0].desc, 'A <b>tale</b>');
    assert.equal(programs[0].episode, 'S2 E5');
    assert.equal(programs[0].category, 'Movies');
  });

  it('keeps only programs in the time window', () => {
    const programs = xmltvPrograms(text, { from: Date.UTC(2026, 11, 3, 4), to: Date.UTC(2026, 11, 3, 12) });
    assert.deepEqual(programs.map((program) => program.title), ['Later']);
  });

  it('matches names loosely', () => {
    assert.equal(channelNameKey('CBC News HD'), channelNameKey('cbc-news'));
  });
});

describe('HLS relay', () => {
  const relay = (url: string) => `/relay?u=${encodeURIComponent(url)}`;

  it('points every address at the relay, resolved against the playlist', () => {
    const text = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio/en.m3u8?sid=1"',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example/k"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000',
      '720/index.m3u8',
      '#EXTINF:6.0,',
      '/abs/seg1.ts',
    ].join('\n');
    const out = hlsRewrite(text, 'https://cdn.example/ch/master.m3u8?jwt=x', relay).split('\n');
    assert.equal(out[1], `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="${relay('https://cdn.example/ch/audio/en.m3u8?sid=1')}"`);
    assert.equal(out[2], `#EXT-X-KEY:METHOD=AES-128,URI="${relay('https://keys.example/k')}"`);
    assert.equal(out[3], '#EXT-X-STREAM-INF:BANDWIDTH=1000');
    assert.equal(out[4], relay('https://cdn.example/ch/720/index.m3u8'));
    assert.equal(out[6], relay('https://cdn.example/abs/seg1.ts'));
  });

  it('tells playlists from media', () => {
    assert.ok(hlsLooksLikePlaylist('application/vnd.apple.mpegurl', 'https://x/a'));
    assert.ok(hlsLooksLikePlaylist('application/octet-stream', 'https://x/a/index.m3u8?t=1'));
    assert.ok(!hlsLooksLikePlaylist('video/mp2t', 'https://x/a/seg.ts'));
    assert.ok(!hlsLooksLikePlaylist('', 'https://x/a/seg.ts'));
  });
});

describe('channel logos', () => {
  /** A transparent 200×100 image with a solid 60×20 block of `color` at (30, 40). */
  const logo = (color: { r: number; g: number; b: number }) => sharp({
    create: { width: 200, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{
    input: { create: { width: 60, height: 20, channels: 4, background: { ...color, alpha: 1 } } },
    left: 30,
    top: 40,
  }]).png().toBuffer();

  it('crops the transparent margins', async () => {
    const { png } = await logoProcess(await logo({ r: 255, g: 255, b: 255 }));
    const meta = await sharp(png).metadata();
    assert.deepEqual([meta.width, meta.height], [60, 20]);
  });

  it('flags logos too dark for the dark tile', async () => {
    assert.equal((await logoProcess(await logo({ r: 20, g: 30, b: 90 }))).dark, true);
    assert.equal((await logoProcess(await logo({ r: 255, g: 255, b: 255 }))).dark, false);
    assert.equal((await logoProcess(await logo({ r: 232, g: 188, b: 90 }))).dark, false);
  });
});
