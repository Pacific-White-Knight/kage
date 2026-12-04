// The release's release-notes.json: every note in a release-notes folder, newest first.
// Run by .github/workflows/release.yml with node 24 (it runs TypeScript as is):
//   node server/scripts/release-notes-json.ts release-notes > release-notes.json
//   node server/scripts/release-notes-json.ts release-notes --new previous.json --markdown
//     (the notes that aren't in the previous release's file, as Markdown for the release page)
import fs from 'node:fs';
import { notesFeedParse, notesRead } from '../src/updates/release-notes.ts';

const args = process.argv.slice(2);
const dir = args[0] || 'release-notes';
const notes = notesRead(dir);

const newIdx = args.indexOf('--new');
if (newIdx >= 0) {
  let before: string[] = [];
  try {
    before = notesFeedParse(JSON.parse(fs.readFileSync(args[newIdx + 1], 'utf8'))).map((n) => n.id);
  } catch {
    /* no previous file: everything is new */
  }
  const fresh = notes.filter((n) => !before.includes(n.id));
  if (args.includes('--markdown')) {
    for (const n of fresh) process.stdout.write(`### ${n.title}\n\n${n.body}\n\n`);
  } else {
    process.stdout.write(JSON.stringify(fresh, null, 2));
  }
} else {
  process.stdout.write(JSON.stringify({ notes }, null, 2));
}
