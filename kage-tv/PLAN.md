# kage-tv — LG webOS TV app (plan)

A packaged webOS app (`.ipk`) for movies and shows on the **LG TV at home**. It talks to the Media
Ninja server over the home network only (see `../server/REMOTE-ACCESS-PLAN.md`: nothing is exposed
to the internet). Decided 2026-11-17: a fully packaged app (not a launcher that loads a page from
the server), LG first. Samsung (Tizen) may come later from the same code, behind the platform layer.

Music stays in KageAmp; the TV app is video first. Music on the TV can come later.

## Shape

- New folder `kage-tv/`: Vite + React 18 + TypeScript, Tailwind like `web/`.
- Uses `@media-ninja/shared` for types and the token API client (`createApiClient`,
  `serverUrlNormalize`). Helpers worth sharing with `web/` (formatting, artwork URLs) move into
  `shared/` instead of being copied.
- `web/`'s components are mouse and desktop oriented; the TV gets its own components (10-foot UI).
- One build (`dist/`), packaged with `appinfo.json` into an `.ipk`.

```
kage-tv/
  appinfo.json           webOS manifest (id, version, icons, disableBackHistoryAPI)
  src/
    platform/            webos.ts, browser.ts: keys, device info, exit, capabilities
    nav/                 spatial navigation setup, focus helpers
    player/              Html5Player (webOS + browser), HLS fallback, track and subtitle handling
    screens/             Connect, Login, WhoIsWatching, Home, Movies, Shows, Detail, Search, Settings, Player
    components/          Rows, posters, buttons, on-screen keyboard
  scripts/               package, install, launch, extend dev session
```

## Tooling and installing on the TV

- **LG developer account** + the **Developer Mode** app from the LG Content Store on the TV.
  Turn on Dev Mode and Key Server, and note the TV's IP and passphrase.
- **webOS CLI** (`@webos-tools/cli` from npm, `ares-*` commands): `ares-setup-device`,
  `ares-package`, `ares-install`, `ares-launch`, `ares-inspect` (Chrome DevTools against the TV).
- **Dev Mode sessions expire after about 50 hours**; when they do, sideloaded apps stop launching
  until it's renewed. Renew from the Developer Mode app or the CLI (check whether the installed CLI
  version has `ares-extend-dev`), and add a scheduled task on the server PC that renews it daily.
- npm scripts: `build`, `package` (→ `.ipk`), `install:tv`, `launch:tv`, `inspect:tv`.
- Day-to-day UI work happens in desktop Chrome (`npm run dev`) with arrow keys; the TV is for
  playback, performance and remote-control checks.

## Platform details to handle

- **Browser engine:** depends on the TV's webOS version (older models have quite old Chromium).
  Set Vite's build target to match, adding `@vitejs/plugin-legacy` if needed. Avoid
  `backdrop-filter` and heavy blur; virtualize long grids; use `?w=` resized WebP artwork.
- **Remote keys:** arrows (37–40), OK (13), Back (461), Play (415), Pause (19), Stop (413),
  Rewind (412), Fast-forward (417), colour keys (403–406). Back must work everywhere: close dialog →
  previous screen → exit prompt on Home. `disableBackHistoryAPI: true` so the app owns Back.
- **Magic Remote pointer:** LG remotes also act as a mouse. Hovering must move focus, and clicking
  must activate, so pointer and arrow navigation don't fight.
- **Spatial navigation:** `@noriginmedia/norigin-spatial-navigation` (or similar). Every screen
  restores the last focused item when you come back to it.
- **Text input:** on-screen keyboard for the server address, login and search (the webOS system
  keyboard also appears for `<input>`; test which is nicer).

## Server work

1. **Phase 0 security fixes first** (`../server/REMOTE-ACCESS-PLAN.md`), especially the profile
   switch: the TV is shared, and its session must never become admin without a password.
2. **Stream tickets.** `<video src>` can't send `Authorization: Bearer`. The playback response gets
   URLs with a short-lived ticket (`/api/stream/<id>?t=…`, HLS playlists rewritten so every segment
   URL carries it). A ticket is bound to user + file (or HLS session) and expires (hours, not
   months). The guard accepts tickets only on stream/HLS/subtitle routes. Never put the session
   token itself in a URL (it would end up in logs).
3. **TV playback profile.** Reuse the `mobile` profile's device caps (`codecs`, `hdr`) and add
   **audio** caps. Today `deviceCanDecode` ignores audio ("the app's FFmpeg plays every audio
   codec"), which is not true on a TV: some LG model years have no DTS, and TrueHD support varies.
   When the video can play but the audio can't, use HLS with **video copy + audio converted**
   (AC3/E-AC3 or AAC) instead of re-encoding the video; the `-c:v copy` path already exists in
   `transcode.service.ts`.
4. **Subtitles endpoint.** There is none yet (native players read subtitle tracks themselves).
   Add `GET /api/subtitles/<fileId>/<track>.vtt`: extract a text subtitle stream (SRT, ASS, mov_text)
   to WebVTT with ffmpeg, cached on disk; plus sidecar `.srt` files next to the video. Image subtitles
   (PGS, VobSub) need burning in, i.e. a video transcode; leave them for later.
5. **Device pairing (later, nice to have).** TV shows a code, you approve it in the web UI and pick
   which profiles the TV may use. Until then: sign in with username + password on the TV once
   (365-day app session, `client: 'app'`, device name "LG TV").

## Phases

### T0 — set up (acceptance: a hello-world `.ipk` launches on the TV)
- LG developer account, Developer Mode on the TV, CLI connected (`ares-setup-device`).
- `kage-tv/` scaffold written by hand (no interactive scaffolders), `appinfo.json`, icons
  (from the shared coin mark), npm scripts, hello world installed and inspected with `ares-inspect`.
- Note the TV's model, webOS version and Chromium version here; set the build target.

### T1 — browse (acceptance: browse the whole library with the remote only)
- Platform layer, spatial navigation, key handling, Back behaviour, pointer support.
- Connect screen (server address, remembered), login, Who's watching (member profiles; admin only
  with password after the Phase 0 fix).
- Home (Continue watching, Recently added rows), Movies grid (sort, filters from the server),
  Shows grid, movie page, show page (seasons, episodes), search with the on-screen keyboard.
- Settings: server, profile, sign out, playback preferences (default quality, audio/subtitle
  language).

### T2 — playback (acceptance: a week of normal watching without falling back to another device)
- Server: stream tickets, TV profile with audio caps, subtitles endpoint.
- Player: direct play with `<video>` (webOS hands it to the TV's own decoders: MKV/MP4, HEVC, HDR10,
  Dolby Vision on models that have it), HLS fallback via the server.
- Capabilities: build the `codecs`/`hdr`/`audio` report from `canPlayType`/`MediaSource.isTypeSupported`
  plus a per-webOS-version table (browser answers on TVs are not always truthful), with manual
  overrides in Settings for when it gets something wrong.
- Controls: play/pause, seek with left/right and the remote's media keys, audio track and subtitle
  pickers (embedded audio via `video.audioTracks` if webOS supports it on this model, otherwise HLS
  with the chosen `audio` index), quality picker.
- Resume and progress (`PUT /api/progress` every 10 s and on exit), Skip intro / Skip credits from
  `segments`, next episode (`nextFileId`), post-play screen.
- Test files: 1080p H.264 + AAC, 4K HEVC HDR10 + E-AC3, Dolby Vision, DTS / TrueHD audio,
  multiple audio tracks, SRT and ASS subtitles, PGS subtitles.

### T3 — polish
- Performance on the real TV (scroll smoothness, memory on long grids, artwork sizes).
- Screensaver/idle behaviour, error screens (server unreachable, session expired), app icon and
  splash.
- Device pairing (server work item 5).
- Optional: music section; Samsung (Tizen) build behind the same platform layer.

## Open questions

- **LG TV model and year** (Settings → Support → TV Information): sets the webOS/Chromium version,
  the JavaScript build target, and which audio and HDR formats it plays.
- Do you already have an LG developer account?
- Should the TV sign in as one shared member profile, or offer every member profile (Who's
  watching), like the web UI?
