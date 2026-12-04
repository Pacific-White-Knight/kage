import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { databaseFileMigrate, dataDirMigrate } from '../src/config/rename-migration.ts';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kage-rename-'));

test('dataDirMigrate moves media-ninja to Kage Server once, with its contents', () => {
  const appData = tempDir();
  fs.mkdirSync(path.join(appData, 'media-ninja', 'images'), { recursive: true });
  fs.writeFileSync(path.join(appData, 'media-ninja', 'config.json'), '{"port":1}');
  let moved = 0;
  const dir = dataDirMigrate(appData, () => { moved += 1; });
  assert.equal(dir, path.join(appData, 'Kage Server'));
  assert.equal(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), '{"port":1}');
  assert.ok(fs.existsSync(path.join(dir, 'images')));
  assert.ok(!fs.existsSync(path.join(appData, 'media-ninja')));
  assert.equal(dataDirMigrate(appData, () => { moved += 1; }), dir);
  assert.equal(moved, 1);
});

test('dataDirMigrate: a fresh install gets Kage Server; an existing one is never replaced', () => {
  const fresh = tempDir();
  assert.equal(dataDirMigrate(fresh), path.join(fresh, 'Kage Server'));
  assert.ok(!fs.existsSync(path.join(fresh, 'Kage Server')), 'creating it is left to dataDirEnsure');

  const both = tempDir();
  fs.mkdirSync(path.join(both, 'media-ninja'));
  fs.mkdirSync(path.join(both, 'Kage Server'));
  fs.writeFileSync(path.join(both, 'Kage Server', 'kage.sqlite'), 'new');
  assert.equal(dataDirMigrate(both), path.join(both, 'Kage Server'));
  assert.equal(fs.readFileSync(path.join(both, 'Kage Server', 'kage.sqlite'), 'utf8'), 'new');
  assert.ok(fs.existsSync(path.join(both, 'media-ninja')));
});

test('databaseFileMigrate renames the database with its -wal and -shm', () => {
  const dir = tempDir();
  for (const suffix of ['', '-wal', '-shm']) fs.writeFileSync(path.join(dir, `media-ninja.sqlite${suffix}`), `old${suffix}`);
  assert.equal(databaseFileMigrate(dir), path.join(dir, 'kage.sqlite'));
  for (const suffix of ['', '-wal', '-shm']) {
    assert.equal(fs.readFileSync(path.join(dir, `kage.sqlite${suffix}`), 'utf8'), `old${suffix}`);
    assert.ok(!fs.existsSync(path.join(dir, `media-ninja.sqlite${suffix}`)));
  }
});

test('databaseFileMigrate finishes a rename that stopped after the -wal file', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'media-ninja.sqlite'), 'db');
  fs.writeFileSync(path.join(dir, 'kage.sqlite-wal'), 'wal');
  databaseFileMigrate(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'kage.sqlite'), 'utf8'), 'db');
  assert.equal(fs.readFileSync(path.join(dir, 'kage.sqlite-wal'), 'utf8'), 'wal');
});

test('databaseFileMigrate leaves kage.sqlite alone once it exists', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'kage.sqlite'), 'new');
  fs.writeFileSync(path.join(dir, 'media-ninja.sqlite'), 'old');
  databaseFileMigrate(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'kage.sqlite'), 'utf8'), 'new');
  assert.equal(fs.readFileSync(path.join(dir, 'media-ninja.sqlite'), 'utf8'), 'old');
});
