// Run with `npm test -w server` (Node 24 runs TypeScript directly).
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { addressIsPrivate, originIsTrusted } from '../src/common/network.ts';
import { imagePathResolve } from '../src/library/image-path.ts';

const ROOT = path.resolve('C:/data/media-ninja/images');

/** What Express hands the route after decoding each `:param` (it decodes `%2F`, `%5C`, `%2E`). */
const params = (url: string) => {
  const [kind, id, file] = url.replace(/^\/api\/images\//, '').split('/').map(decodeURIComponent);
  return { kind, id, file };
};

describe('imagePathResolve', () => {
  it('serves real artwork paths', () => {
    assert.equal(
      imagePathResolve(ROOT, 'movies', '3f9c2a1e-5b7d-4c11-9e2a-0b6f1d2c3e4f', 'poster.jpg'),
      path.join(ROOT, 'movies', '3f9c2a1e-5b7d-4c11-9e2a-0b6f1d2c3e4f', 'poster.jpg'),
    );
    assert.equal(
      imagePathResolve(ROOT, 'tracks', '01', '0122b1018fc9538657380e1e6aa02923988205df.png'),
      path.join(ROOT, 'tracks', '01', '0122b1018fc9538657380e1e6aa02923988205df.png'),
    );
    assert.ok(imagePathResolve(ROOT, 'music-artists', 'abc', 'photo.jpg'));
  });

  it('rejects encoded traversal from the URL', () => {
    const urls = [
      '/api/images/..%2F..%2F..%2FWindows/System32/drivers%2Fetc%2Fhosts',
      '/api/images/movies/..%2F..%2F..%2Fconfig.json/x',
      '/api/images/movies/..%5C..%5C..%5Cmedia-ninja.sqlite/x',
      '/api/images/movies/x/..%5C..%5C..%5Cconfig.json',
      '/api/images/movies/%2E%2E/config.json',
      '/api/images/movies/..%2F..%2F/config.json',
      '/api/images/movies/x/..',
      '/api/images/movies/x/C%3A%5CWindows%5Cwin.ini',
      '/api/images/movies/x/%2Fetc%2Fpasswd',
      '/api/images/movies/x/poster.jpg%00.png',
      '/api/images/movies/x/poster.jpg%3A%24DATA',
    ];
    for (const url of urls) {
      const { kind, id, file } = params(url);
      assert.equal(imagePathResolve(ROOT, kind, id, file), null, url);
    }
  });

  it('rejects unknown kinds, dot names, device names and non-strings', () => {
    assert.equal(imagePathResolve(ROOT, '..', 'x', 'y.jpg'), null);
    assert.equal(imagePathResolve(ROOT, 'backups', 'x', 'y.jpg'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', '.', 'y.jpg'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', 'x', '.hidden'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', 'x', 'a..b'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', 'x', 'NUL'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', 'x', 'con.jpg'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', '', 'y.jpg'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', ['x'], 'y.jpg'), null);
    assert.equal(imagePathResolve(ROOT, 'movies', 'x', 'a'.repeat(201)), null);
  });
});

describe('addressIsPrivate', () => {
  it('accepts loopback, LAN, link-local and Tailscale', () => {
    for (const ip of [
      '127.0.0.1', '::1', '::ffff:127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.20',
      '::ffff:192.168.1.20', '169.254.10.10', '100.64.0.1', '100.101.102.103', '100.127.255.255',
      'fd7a:115c:a1e0::1', 'fe80::1%12', 'FD00::1',
    ]) {
      assert.equal(addressIsPrivate(ip), true, ip);
    }
  });

  it('rejects public and malformed addresses', () => {
    for (const ip of [
      '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.1.1', '100.63.255.255', '100.128.0.1', '11.0.0.1',
      '::ffff:8.8.8.8', '2001:4860:4860::8888', '', 'localhost', 'not-an-ip', undefined, null,
    ]) {
      assert.equal(addressIsPrivate(ip), false, String(ip));
    }
  });
});

describe('originIsTrusted', () => {
  it('trusts the server itself and localhost dev servers', () => {
    assert.equal(originIsTrusted('http://192.168.1.20:18470', '192.168.1.20:18470'), true);
    assert.equal(originIsTrusted('http://media-pc:18470', 'MEDIA-PC:18470'), true);
    assert.equal(originIsTrusted('http://localhost:5173', '127.0.0.1:18470'), true);
    assert.equal(originIsTrusted('http://127.0.0.1:5173', '127.0.0.1:18470'), true);
    assert.equal(originIsTrusted('http://[::1]:5173', '127.0.0.1:18470'), true);
  });

  it('does not trust other sites, null or file origins', () => {
    assert.equal(originIsTrusted('https://evil.example', '192.168.1.20:18470'), false);
    assert.equal(originIsTrusted('http://192.168.1.20:8080', '192.168.1.20:18470'), false);
    assert.equal(originIsTrusted('http://localhost.evil.example', '192.168.1.20:18470'), false);
    assert.equal(originIsTrusted('null', '192.168.1.20:18470'), false);
    assert.equal(originIsTrusted('file://', '192.168.1.20:18470'), false);
    assert.equal(originIsTrusted(undefined, '192.168.1.20:18470'), false);
    assert.equal(originIsTrusted('http://192.168.1.20:18470', undefined), false);
  });
});
