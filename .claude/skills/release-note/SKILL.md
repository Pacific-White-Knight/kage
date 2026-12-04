---
name: release-note
description: Write or update a Kage release note in release-notes/ for the current changes. Use when finishing a change people using Kage will notice (a feature, a changed screen or behaviour, a fix they ran into), before committing it, or when the user asks for release notes or "what's new".
---

# Write a release note

Kage's release notes are files in `release-notes/`; `release-notes/README.md` has the format. Each
person sees them once after an update ("What's new"), so write them for people using Kage.

1. **See what changed.** Read `git diff` and `git diff --staged` (and `git log main..HEAD` on a
   branch). Note what someone using Kage would notice. Skip internal work: refactors, tests, build
   and CI scripts, docs. If nothing is noticeable, say so and stop.
2. **Check the existing notes.** List `release-notes/`. If a note already covers this feature (often
   from earlier commits on the same branch), update that note instead of adding one.
3. **Pick the apps.** `server` covers the server, the web UI and the TV UI (`kage-tv/`).
   `desktop` is `desktop-electron/`; `kageamp` and `kage-mobile` are the Android apps. A change in
   `shared/` belongs to the apps whose behaviour it changes.
4. **Write it.** `release-notes/<today, YYYY-MM-DD>-<short-name>.md`:
   - `title`: one short line saying what's new, in plain words ("Record a whole series", not
     "Add series recording rules to LiveTvRecorder").
   - Body: a sentence or two on what people can do now, then a short `- ` list if there's more.
     Name the screen or the button as it appears in Kage (**bold** for those). No code names, file
     paths or internals.
5. **Check it parses:** `node server/scripts/release-notes-json.ts release-notes` lists it.
6. Show the user the note in your reply, and say it ships with the next build of its app.
