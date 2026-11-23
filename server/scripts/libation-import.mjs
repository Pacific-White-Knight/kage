#!/usr/bin/env node
/**
 * Imports audiobooks Libation downloaded (one M4B per book) into an Audio library: one folder per
 * book named "Author - Title", one .m4a per chapter ("001 - Opening Credits.m4a"; partsOrder keeps
 * that numbering), the cover as cover.jpg, and any companion PDF. Audio is stream-copied (lossless).
 *
 * Books are built in a staging folder next to the library and moved in when complete, so a scan never
 * sees half a book. Books already in the library (same folder name) and files Libation is still
 * writing are skipped, so it can be rerun as more books download.
 *
 *   node scripts/libation-import.mjs [--dry-run] [--only <name part>] [--books <Libation Books dir>] [--dest <library dir>]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const argValue = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const dryRun = process.argv.includes('--dry-run');
/** Only books whose Libation folder name contains this. */
const only = argValue('--only', '');
const libationDir = path.join(os.homedir(), 'Libation');
const booksDir = argValue('--books', path.join(libationDir, 'Books'));
const destDir = argValue('--dest', 'Z:\\audio\\audio books');
// Outside the library root (a sibling, not "audio books.staging", which a prefix match would include).
const stagingDir = path.join(path.dirname(destDir), '_audiobook-staging');
/** A file changed this recently may still be downloading. */
const SETTLE_MS = 3 * 60 * 1000;

/** Windows-safe file or folder name: "Chapter 1: Owl Post" → "Chapter 1 - Owl Post". */
const safeName = (text) => text
  .replace(/\s*:\s*/g, ' - ')
  .replace(/\?/g, '？')
  .replace(/[<>"/\\|*\x00-\x1f]/g, '')
  .replace(/[’‘]/g, "'")
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/[. ]+$/, '');

const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${cmd} ${args.slice(0, 6).join(' ')}…: ${result.stderr || result.error}`);
  return result.stdout;
};

const db = new Database(path.join(libationDir, 'LibationContext.db'), { readonly: true });
const bookByAsin = db.prepare('SELECT BookId, Title FROM Books WHERE AudibleProductId = ?');
// Role 1 = author; "Stephen Fry - introductions" style entries are contributors, not the author.
const authorsOf = db.prepare(`SELECT c.Name FROM BookContributor bc JOIN Contributors c ON c.ContributorId = bc.ContributorId
  WHERE bc.BookId = ? AND bc.Role = 1 ORDER BY bc."Order"`);

/** "Harry Potter and the Deathly Hallows (Narrated by Stephen Fry)" by J.K. Rowling → "J.K. Rowling - Harry Potter and the Deathly Hallows". */
const folderNameFor = (asin, fallback) => {
  const book = bookByAsin.get(asin);
  if (!book) return safeName(fallback);
  const title = book.Title.replace(/\s*\(Narrated by [^)]*\)\s*$/i, '').replace(/\s*:.*$/, '');
  const author = authorsOf.all(book.BookId).map((row) => row.Name).find((name) => !/ - /.test(name));
  return safeName(author ? `${author} - ${title}` : title);
};

const chaptersOf = (file) => {
  const raw = JSON.parse(run('ffprobe', ['-v', 'error', '-show_chapters', '-show_entries', 'format=duration', '-of', 'json', file]));
  return {
    duration: Number(raw.format?.duration) || 0,
    chapters: (raw.chapters || [])
      .map((chapter) => ({ start: Number(chapter.start_time), end: Number(chapter.end_time), title: chapter.tags?.title || '' }))
      .filter((chapter) => chapter.end > chapter.start),
  };
};

const bookImport = (bookDir) => {
  const files = fs.readdirSync(bookDir);
  const m4b = files.find((name) => name.toLowerCase().endsWith('.m4b'));
  if (!m4b) return 'no m4b';
  const source = path.join(bookDir, m4b);
  if (Date.now() - fs.statSync(source).mtimeMs < SETTLE_MS) return 'still downloading';
  const asin = /\[([0-9A-Z]{10})\]\s*$/.exec(path.basename(bookDir))?.[1];
  const folderName = folderNameFor(asin, path.basename(bookDir).replace(/\s*\[[^\]]*\]\s*$/, ''));
  const target = path.join(destDir, folderName);
  if (fs.existsSync(target)) return `exists: ${folderName}`;

  const { duration, chapters } = chaptersOf(source);
  if (dryRun) return `would create ${folderName} (${chapters.length || 1} parts, ${(duration / 3600).toFixed(1)} h)`;

  const stage = path.join(stagingDir, folderName);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  // The cover Libation embedded (an attached MJPEG picture), for the collection art.
  try {
    run('ffmpeg', ['-v', 'error', '-y', '-i', source, '-map', '0:v:0', '-c', 'copy', '-frames:v', '1', path.join(stage, 'cover.jpg')]);
  } catch {
    // No cover: Media Ninja looks one up on Open Library.
  }
  for (const extra of files.filter((name) => /\.(pdf|jpe?g|png)$/i.test(name))) {
    fs.copyFileSync(path.join(bookDir, extra), path.join(stage, safeName(extra.replace(/\s*\[[0-9A-Z]{10}\]/, ''))));
  }

  const parts = chapters.length ? chapters : [{ start: 0, end: duration, title: folderName }];
  const width = Math.max(3, String(parts.length).length);
  parts.forEach((part, index) => {
    const number = String(index + 1).padStart(width, '0');
    const title = safeName(part.title) || `Part ${index + 1}`;
    const out = path.join(stage, `${number} - ${title}.m4a`);
    run('ffmpeg', [
      '-v', 'error', '-y',
      '-ss', part.start.toFixed(3), '-to', part.end.toFixed(3), '-i', source,
      '-map', '0:a:0', '-c', 'copy', '-map_chapters', '-1', '-map_metadata', '0',
      '-metadata', `title=${part.title || title}`, '-metadata', `track=${index + 1}/${parts.length}`,
      '-movflags', '+faststart', out,
    ]);
  });

  fs.mkdirSync(destDir, { recursive: true });
  fs.renameSync(stage, target);
  return `created ${folderName} (${parts.length} parts)`;
};

const bookDirs = fs.readdirSync(booksDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .filter((entry) => !only || entry.name.toLowerCase().includes(only.toLowerCase()))
  .map((entry) => path.join(booksDir, entry.name))
  .sort();
let failed = 0;
for (const bookDir of bookDirs) {
  const started = Date.now();
  try {
    const result = bookImport(bookDir);
    console.log(`${path.basename(bookDir)}: ${result}${result.startsWith('created') ? ` in ${Math.round((Date.now() - started) / 1000)} s` : ''}`);
  } catch (err) {
    failed++;
    console.error(`${path.basename(bookDir)}: FAILED ${err.message}`);
  }
}
try {
  fs.rmdirSync(stagingDir);
} catch {
  // Not empty (a failed book) or never created.
}
process.exit(failed ? 1 : 0);
