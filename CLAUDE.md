# Kage

## Release notes

Every change someone using Kage would notice gets a release note in `release-notes/`, written in
the same change (same commit or PR), not later: a new feature, a changed screen or behaviour, a fix
people ran into. Internal work (refactors, tests, build scripts, docs) doesn't need one.

- One file per change: `release-notes/YYYY-MM-DD-short-name.md`, with `title` and `apps` front
  matter. The format and examples are in `release-notes/README.md`.
- Write for people using Kage: what they can do now, in a line or two and a short list. Not how it
  was built.
- Several commits toward one feature share one note: update it rather than adding another.
- The `/release-note` skill drafts one from the current changes.

Each person sees the notes once after an update ("What's new"), and the release page lists them, so
a change without a note goes out unannounced.
