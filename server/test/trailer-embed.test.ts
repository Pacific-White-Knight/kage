import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { trailerEmbedHtml, trailerKeyValid } from '../src/trailer/trailer-embed.ts';

describe('trailerKeyValid', () => {
  it('accepts YouTube ids', () => {
    for (const key of ['dQw4w9WgXcQ', 'a-b_c1D2e3F', 'abcdef']) assert.equal(trailerKeyValid(key), true, key);
  });

  it('rejects anything that could break out of the page', () => {
    for (const key of ['', 'abc', '"><script>', 'abc def ghi', "x';alert(1)//", 'a'.repeat(21), ['dQw4w9WgXcQ'], undefined]) {
      assert.equal(trailerKeyValid(key), false, String(key));
    }
  });
});

describe('trailerEmbedHtml', () => {
  it('embeds the key in the no-cookie player', () => {
    const html = trailerEmbedHtml('dQw4w9WgXcQ');
    assert.match(html, /var key = "dQw4w9WgXcQ";/);
    assert.match(html, /https:\/\/www\.youtube-nocookie\.com\/embed\//);
  });
});
