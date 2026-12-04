// Run with `npm test -w server`.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { relayLinks } from '../src/livetv/relay-links.ts';

const key = randomBytes(32);
const { relayPath, relayVerify } = relayLinks(() => key);

const parse = (link: string) => {
  const q = new URL(link, 'http://server').searchParams;
  return { u: q.get('u') ?? '', s: q.get('s') ?? '', k: q.get('k') ?? '' };
};

describe('Live TV relay links', () => {
  it('signs a short address into the link', () => {
    const url = 'https://cdn.example/ch/720/index.m3u8?sid=1';
    const { u, s, k } = parse(relayPath('ch1', url));
    assert.equal(k, '');
    assert.equal(relayVerify('ch1', u, s), url);
    assert.equal(relayVerify('ch2', u, s), null);
    assert.equal(relayVerify('ch1', u, `${s.slice(0, -1)}x`), null);
  });

  it('gives a long address (Pluto JWT) a short link that mpv/FFmpeg will not cut', () => {
    const url = `https://pluto.example/stitch/hls/channel/x/playlist.m3u8?jwt=${'a'.repeat(3600)}`;
    const link = relayPath('ch1', url);
    assert.ok(link.length < 200, `link is ${link.length} characters`);
    const { u, s, k } = parse(link);
    assert.ok(k && !u && !s);
    assert.equal(relayVerify('ch1', '', '', k), url);
    assert.equal(relayVerify('ch2', '', '', k), null);
    assert.equal(relayVerify('ch1', '', '', 'made-up-key'), null);
  });
});
