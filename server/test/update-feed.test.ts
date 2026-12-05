import assert from 'node:assert/strict';
import { test } from 'node:test';
import { androidVersionCode, feedAppIsServer, feedParse, serverFeedApp, versionNewer, versionTextParse } from '../src/updates/update-feed.ts';

test('versionNewer compares part by part', () => {
  assert.equal(versionNewer('0.1.12', '0.1.9'), true);
  assert.equal(versionNewer('0.1.9', '0.1.12'), false);
  assert.equal(versionNewer('0.2.0', '0.1.99'), true);
  assert.equal(versionNewer('1.0', '1.0.0'), false);
  assert.equal(versionNewer('0.1.3', '0.1.3'), false);
  assert.equal(versionNewer('1.1.0 (29937830)', '1.0.5'), true);
  // Unreadable versions never count as newer.
  assert.equal(versionNewer('deployed', '0.1.0'), false);
  assert.equal(versionNewer('0.1.4', ''), false);
});

test('versionTextParse reads the installer VERSION.txt', () => {
  assert.deepEqual(versionTextParse('Kage Server 0.1.3 (0a7ddce)\r\n'), { version: '0.1.3', commit: '0a7ddce' });
  assert.deepEqual(versionTextParse('﻿Kage Server 0.2.10'), { version: '0.2.10', commit: null });
  // backend-prod.ps1's deploys aren't release versions.
  assert.equal(versionTextParse('deployed 2026-12-03 21:00, commit 0ec343a'), null);
});

test('androidVersionCode reads the bracketed code', () => {
  assert.equal(androidVersionCode('1.1.0 (29937830)'), 29937830);
  assert.equal(androidVersionCode('0.1.0'), null);
});

test('feedParse keeps well-formed entries and fills in the Android versionCode', () => {
  const feed = feedParse({
    server: { name: 'Kage Server (Windows)', file: 'Kage-Server-Setup.exe', version: '0.1.3', commit: '0a7ddce', run: 3, sha256: 'AB'.repeat(32), size: 123 },
    desktop: { name: 'Kage for Windows', file: 'Kage-Setup.exe', version: '0.1.2', sha256: 'not-a-hash' },
    'kage-mobile': { name: 'Kage (Android video)', file: 'Kage.apk', version: '0.1.0 (29937830)' },
    kageamp: { name: 'KageAmp', file: '../../etc/passwd', version: '1.0.0' },
    other: { file: 'x.exe', version: '1' },
  });
  assert.deepEqual(Object.keys(feed).sort(), ['desktop', 'kage-mobile', 'server']);
  assert.equal(feed.server?.sha256, 'ab'.repeat(32));
  assert.equal(feed.desktop?.sha256, undefined);
  assert.equal(feed['kage-mobile']?.versionCode, 29937830);
  assert.deepEqual(feedParse(null), {});
});

test('a Mac server updates from its own entry, next to the Windows one', () => {
  const feed = feedParse({
    server: { name: 'Kage Server (Windows)', file: 'Kage-Server-Setup.exe', version: '0.1.40' },
    'server-mac': { name: 'Kage Server (Mac)', file: 'Kage-Server.dmg', version: '0.1.40', sha256: 'cd'.repeat(32) },
  });
  assert.equal(serverFeedApp('darwin'), 'server-mac');
  assert.equal(serverFeedApp('win32'), 'server');
  assert.equal(feed[serverFeedApp('darwin')]?.file, 'Kage-Server.dmg');
  assert.equal(feed[serverFeedApp('win32')]?.file, 'Kage-Server-Setup.exe');
  // Neither is handed to devices as an app.
  assert.equal(feedAppIsServer('server'), true);
  assert.equal(feedAppIsServer('server-mac'), true);
  assert.equal(feedAppIsServer('desktop'), false);
});
