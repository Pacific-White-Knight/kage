import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { noteParse, notesFeedParse, notesRead } from '../src/updates/release-notes.ts';

test('noteParse reads the front matter and the body', () => {
  const note = noteParse('2026-12-04-thing', '---\r\ntitle: "A thing"\r\napps: [server, kageamp, nope]\r\n---\r\nBody **here**.\r\n');
  assert.deepEqual(note, { id: '2026-12-04-thing', date: '2026-12-04', title: 'A thing', apps: ['server', 'kageamp'], body: 'Body **here**.' });
});

test('noteParse: server when apps is left out; null without a date or a title', () => {
  assert.deepEqual(noteParse('2026-01-02-x', '---\ntitle: X\n---\n')?.apps, ['server']);
  assert.equal(noteParse('thing', '---\ntitle: X\n---\n'), null);
  assert.equal(noteParse('2026-01-02-x', 'no front matter'), null);
});

test('notesRead skips the README and sorts newest first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  fs.writeFileSync(path.join(dir, 'README.md'), '---\ntitle: not a note\n---\n');
  fs.writeFileSync(path.join(dir, '2026-01-01-a.md'), '---\ntitle: A\n---\n');
  fs.writeFileSync(path.join(dir, '2026-02-01-b.md'), '---\ntitle: B\n---\n');
  assert.deepEqual(notesRead(dir).map((n) => n.id), ['2026-02-01-b', '2026-01-01-a']);
  assert.deepEqual(notesRead(path.join(dir, 'missing')), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('notesFeedParse keeps well-formed notes', () => {
  const notes = notesFeedParse({ notes: [
    { id: '2026-03-01-ok', title: 'OK', apps: ['desktop'], body: 'b' },
    { id: 'bad id', title: 'x' },
    { id: '2026-03-02-no-title' },
  ] });
  assert.deepEqual(notes, [{ id: '2026-03-01-ok', date: '2026-03-01', title: 'OK', apps: ['desktop'], body: 'b' }]);
});
