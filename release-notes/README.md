# Release notes

One Markdown file per change people will notice, written with the change and kept here for good.
This folder is the history: GitHub keeps only the newest release, so the notes live in git.

## Where they show up

- **Kage (web and desktop):** after the server updates, each person sees a "What's new" window
  once, with the notes they haven't seen. Everything is under the account menu, **What's new**.
- **Settings → Server:** when an update is available, its notes are shown before you install it.
- **The GitHub release page:** the notes that are new since the previous release.

The server carries this folder (scripts/pack-server.ps1, scripts/backend-prod.ps1), and each
release publishes every note as `release-notes.json` (.github/workflows/release.yml).
A note on its own doesn't start a build: it ships with the next build of its app.

## Writing one

File name: `YYYY-MM-DD-short-name.md`, the date it was written. Then:

```markdown
---
title: Record a whole series
apps: server
---
On a program in the guide, **Record series** records every airing of that title on that channel.

- Recordings go to the Recordings library
- Turn on *Organize recordings* (Settings → Tasks) to move them into your TV library
```

- `title`: one short line, what changed for the person using Kage.
- `apps`: who gets it: `server` (the server, the web UI, the TV UI at /tv), `desktop`, `kageamp`,
  `kage-mobile`; several with commas. `server` when left out.
- The body: short paragraphs and `- ` lists; `**bold**`, `*italic*` and `` `code` `` work. Say what people can
  do now, not how it was built.

Edit a note freely until its app ships; after that, fix mistakes but don't rewrite history.
