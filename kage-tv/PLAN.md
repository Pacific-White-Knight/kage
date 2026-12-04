# kage-tv — the 10-foot UI (plan)

Kage for the big screen: remote, gamepad or keyboard, from the KageTV design. **One UI, several
shells** (decided 2026-12-03):

| Device | Shell | Video |
|---|---|---|
| Windows PC, Mac mini | desktop-electron, **Big Picture** mode (loads `<server>/tv/` fullscreen) | mpv under the page (`window.mediaNinja.player`) |
| Any browser | `<server>/tv/` | `<video>`: direct play or the server's HLS (`browser` profile) |
| LG TV | packaged webOS app (`.ipk`), later | `<video>` (the TV's decoders) |
| Samsung TV | packaged Tizen app (`.wgt`), later | `<video>` or AVPlay |

It talks to the Kage server over the home network only (see `../server/REMOTE-ACCESS-PLAN.md`:
nothing is exposed to the internet).

## Status

**v1 (built):** served by the server at `/tv` (`server/src/main.ts`), using the server's cookie
session (same origin), so the desktop app's sign-in carries over and media URLs need no tokens.
Platforms: `browser` and `electron` (`src/platform/`). Desktop Big Picture: tray → Big Picture,
the web UI's account menu → Big Picture, or `--big-picture` on the command line; Settings → Exit
Big Picture goes back.

Screens: Home, Movies, TV, movie / show / person pages, Search (on-screen keyboard), Live guide,
Recordings, Player (files and live), Music (albums, artists, playlists), album / playlist / artist
pages, Audio (audiobooks, radio), Now playing, Settings, Who's watching, Sign in.

**Next:** packaged TV builds (below). They run from their own origin, so they need a server
address + app token (`client: 'app'`) and the server's **stream tickets** (server work 2) before
`<video>` / `<img>` can load anything.

## Shape

- `kage-tv/`: Vite + React 18 + TypeScript, plain CSS (`src/styles.css`, the design's tokens), no
  Tailwind. A 1920×1080 stage scaled to the window.
- Uses `@media-ninja/shared` for types and the API client.
- `web/`'s components are mouse and desktop oriented; the TV has its own (10-foot UI).

```
kage-tv/
  src/
    platform/   browser.ts, electron.ts (later webos.ts, tizen.ts): remote key codes, exit, native player
    nav/        focus.ts (spatial focus, as the design: data-f / data-k, nearest in direction,
                per-screen memory, data-scroll containers, data-modal traps), input.ts (keyboard,
                remote keys, gamepad, media keys → actions; screens intercept with useAction)
    app/        App (stage, shell, gates), router (stack + root tabs), session, settings, TopBar
    player/     audio.ts (music / spoken queue), video + live engines (mpv or <video>)
    screens/    one file per screen
    ui/         Focusable, cards, rows, buttons, chips, sheets, pickers, toast, hints, keyboard
```

Dev: `npm run dev -w kage-tv` (port 5174, proxies /api to the backend) in a browser with the arrow
keys; `npm run build -w kage-tv` for the copy the server serves at /tv (the web's Vite dev server
proxies /tv to the backend, so the dev desktop app's Big Picture shows the build).

## Packaged TV builds (later)

Each adds `src/platform/<name>.ts` (key codes, exit, device caps) and its packaging. Shared needs:
a Connect screen (server address; discovery can't use UDP from a TV page), token sign-in, stream
tickets, and a build target for the TV's engine (`@vitejs/plugin-legacy` for old webOS).

**Samsung (Tizen):** Tizen Studio + certificate, Developer Mode on the TV, `.wgt` with `config.xml`.
Back is keyCode 10009; media keys must be registered (`tizen.tvinputdevice.registerKey`).

**LG (webOS):** below.

## Tooling and installing on the LG TV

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
- **Spatial navigation:** done in `src/nav/focus.ts` (no library). Every screen restores the last
  focused item when you come back to it.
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

## Phases (webOS)

T1's screens exist already (v1 at /tv); for the TV they need the Connect screen and token sign-in.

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
