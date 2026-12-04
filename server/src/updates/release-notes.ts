import fs from 'fs';
import path from 'path';

/**
 * Release notes: one Markdown file per change in the repository's release-notes/ folder (its
 * README says how to write one). They're kept in git for good; every server package carries the
 * folder (pack-server.ps1, backend-prod.ps1) and every release publishes them as
 * release-notes.json (.github/workflows/release.yml), which a server reads to say what an update
 * brings before it installs it.
 *
 * Plain TypeScript with no Nest and no local imports: the release workflow runs it with node
 * (server/scripts/release-notes-json.ts).
 */

/** Which app a note is about (versions.json's keys). The web UI and the TV UI come with the server. */
export type NoteApp = 'server' | 'desktop' | 'kageamp' | 'kage-mobile';
export const NOTE_APPS: NoteApp[] = ['server', 'desktop', 'kageamp', 'kage-mobile'];

export interface IReleaseNote {
  /** The file's name without .md: "2026-12-04-server-updates". */
  id: string;
  /** "2026-12-04": the start of the file name. */
  date: string;
  title: string;
  apps: NoteApp[];
  /** Markdown: paragraphs and "- " lists, **bold** and `code`. */
  body: string;
}

const ID = /^(\d{4}-\d{2}-\d{2})-[\w.-]+$/;

/** The front matter's `apps`: "[server, kageamp]" or "server, kageamp"; server when left out. */
const appsParse = (raw: string | undefined): NoteApp[] => {
  if (!raw) return ['server'];
  const apps = raw.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
  const known = apps.filter((a): a is NoteApp => (NOTE_APPS as string[]).includes(a));
  return known.length ? [...new Set(known)] : ['server'];
};

/** One note file. Null when its name doesn't start with a date or it has no title. */
export const noteParse = (id: string, raw: string): IReleaseNote | null => {
  const m = ID.exec(id);
  if (!m) return null;
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const fields: Record<string, string> = {};
  let body = text;
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (front) {
    for (const line of front[1].split('\n')) {
      const kv = /^(\w+)\s*:\s*(.*)$/.exec(line.trim());
      if (kv) fields[kv[1].toLowerCase()] = kv[2].trim().replace(/^['"]|['"]$/g, '');
    }
    body = text.slice(front[0].length);
  }
  const title = fields.title;
  if (!title) return null;
  return { id, date: m[1], title, apps: appsParse(fields.apps), body: body.trim() };
};

/** Newest first (by date, then file name). */
export const notesSort = (notes: IReleaseNote[]) => notes.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

/** Every note in a release-notes folder (none when there's no folder). */
export const notesRead = (dir: string): IReleaseNote[] => {
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const notes: IReleaseNote[] = [];
  for (const file of files) {
    if (!file.endsWith('.md') || /^readme\.md$/i.test(file)) continue;
    try {
      const note = noteParse(file.slice(0, -3), fs.readFileSync(path.join(dir, file), 'utf8'));
      if (note) notes.push(note);
    } catch {
      /* unreadable: skipped */
    }
  }
  return notesSort(notes);
};

/** A release's release-notes.json, keeping only well-formed notes. */
export const notesFeedParse = (raw: unknown): IReleaseNote[] => {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { notes?: unknown }).notes) ? (raw as { notes: unknown[] }).notes : [];
  const notes: IReleaseNote[] = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.title !== 'string' || !ID.test(r.id)) continue;
    const apps = Array.isArray(r.apps) ? r.apps.filter((a): a is NoteApp => (NOTE_APPS as unknown[]).includes(a)) : [];
    notes.push({ id: r.id, date: r.id.slice(0, 10), title: r.title, apps: apps.length ? apps : ['server'], body: typeof r.body === 'string' ? r.body : '' });
  }
  return notesSort(notes);
};
