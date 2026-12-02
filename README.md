# Kage

A self-hosted media server for movies, TV, music, and audiobooks, with its own desktop, phone,
tablet, and music apps. One Nest process on the server PC owns the library, metadata, and ffmpeg.
Local accounts keep separate watch history, and each library can be shared with everyone or only
some accounts. Nothing is exposed to the internet: away from home, reach it with Tailscale.

The project started as **Media Ninja**; the apps and the repo are now **Kage**. The old name is
still in code identifiers (`@media-ninja/shared`, `MEDIA_NINJA_URL`, `%APPDATA%\media-ninja`, the
"Media Ninja Server" logon task), so existing installs keep their data.

## Features

- **Movies and TV**: scanning and matching (Fix match, bulk match, Unmatched and Damaged lists),
  TMDB metadata, OMDb ratings, cast and person pages, collections, trailers, multiple versions,
  "more like this", and pages for titles that aren't in the library yet.
- **Connect to Providers**: sign in a store (Amazon, Xfinity, DirecTV, Apple TV, Fandango at Home,
  Google TV, Microsoft) and import the movies and shows you own there. Matched titles join Movies
  and TV the same way a library folder does. Kage stores the account name, not the store password,
  and does not play the store's stream. Watch opens that store.
- **Playback**: direct play of the original file wherever possible (mpv in the desktop app,
  ExoPlayer on Android), transcode / HLS for browsers that can't. Intro, credits, recap and preview
  detection with skip buttons, chapter titles, subtitles, a post-play screen, resume across devices.
- **Music**: albums, artists, playlists, radio (track, album, artist, mix and mood stations),
  similar artists, synced lyrics (tags or LRCLIB), loudness leveling (ReplayGain tags, or measured
  with EBU R128), and soundtrack albums linked to their films.
- **Get album**: queue an album (track list from Deezer) or a YouTube playlist. Tracks are fetched
  as audio through a separate youtube-downloader service, tagged, filed into a music library and
  scanned. A movie's page suggests its soundtrack and can fetch it the same way.
- **Audiobooks and spoken audio**: books, old-time radio and comedy albums as collections, covers
  from Open Library (or uploaded), played state. `server/scripts/libation-import.mjs` imports
  Audible books downloaded with Libation, split into one file per chapter.
- **Downloads**: file-host downloads (Rapidgator) with archive extraction and saved archive
  passwords, an inbox that proposes where each finished movie or episode goes, and "Find download"
  links to search sites you configure.
- **Accounts**: admin and member profiles ("Who is watching?"), per-library access, cookie login
  for web and desktop, long-lived tokens for the apps, login rate limiting, an activity log.
- **Scheduled tasks**: episode images, intro / credits / recap detection, metadata refresh,
  database backups, cache cleanup.

## What's in this repo

One server, one shared API package, and several clients that talk to it.

| Folder | What it is | Status |
| --- | --- | --- |
| [`server/`](server/) | The backend (NestJS + SQLite). Everything else talks to it. | Active |
| [`web/`](web/) | The web UI (React 18 + Vite). Also the UI inside the desktop app. | Active |
| [`shared/`](shared/) | API types + a token-based API client, used by `web/` and the mobile apps. | Active |
| [`desktop-electron/`](desktop-electron/) | **Kage** for Windows: the web UI in Electron, with mpv playing video directly. | Active: **the** desktop app |
| [`kage-mobile/`](kage-mobile/) | **Kage** for phones and tablets: movies and shows. Expo + native ExoPlayer. | Active, Android (iOS later) |
| [`kageamp/`](kageamp/) | **KageAmp**: music and audiobook app, Plexamp style. Expo + native Media3 audio engine. | Active, Android |
| [`kage-tv/`](kage-tv/) | **Kage** for LG webOS TVs, a packaged app. | Planned ([PLAN.md](kage-tv/PLAN.md)) |
| [`scripts/`](scripts/) | Windows scripts to run the backend in production on the server PC. | Active |
| [`desktop-electron-legacy/`](desktop-electron-legacy/) | The first Electron app. Plays through the browser's `<video>`, no mpv. | Legacy, reference only |
| [`desktop-qt-legacy/`](desktop-qt-legacy/) | C++ Qt 6 + libmpv desktop app. | Abandoned, reference only |

### `server/` — the backend

NestJS + TypeORM on SQLite (`better-sqlite3`), on port **18470**. In production it also serves the
built `web/dist`, so one port serves both the API and the UI. Data lives in `%APPDATA%\media-ninja`.

What it owns (one folder per module in `server/src/`):

- **Libraries and scanning** (`library`, `scan`): library folders (Movies, TV, Music, Mixed,
  Audio), file scanning, matching files to movies / shows / episodes, TMDB pages for titles not in
  the library, person credits.
- **Connect to Providers** (`providers`): a signed-in store's titles, matched on TMDB and filed as
  movies and shows. The account name is stored; the store password is not, and the store's video
  is not fetched.
- **Library access** (`access`): a library is shared with everyone (the default) or restricted to
  admins and chosen members. A title is hidden from a member when all of its files are in libraries
  they can't see.
- **Metadata** (`metadata`): TMDB for movies and TV, OMDb ratings, MusicBrainz for music, image cache.
- **Playback** (`playback`, `ffmpeg`): range-request streaming of the original file (direct play) and
  ffmpeg transcode / HLS for browsers that can't play the file.
- **Trailers** (`trailer`): a server-hosted YouTube embed page (`youtube-nocookie.com` only, strict
  CSP) that the web overlay frames and kage-mobile opens in a WebView.
- **Music** (`music`): the music API the apps use; radio stations and moods, similar artists
  (Deezer), lyrics (tags or LRCLIB), loudness per track, soundtrack albums linked to movies by
  title, and soundtrack suggestions (Deezer, Wikidata).
- **Music downloads** (`music-download`): the "Get album" queue. Deezer supplies the track list;
  each track is found and fetched through the youtube-downloader service (yt-dlp in Docker, at
  `MN_YOUTUBE_DOWNLOADER_URL`, default `http://localhost:3501`), then tagged with ffmpeg and filed.
  The queue pauses by itself when the service is down (and resumes when it's back), when YouTube
  refuses it (rebuild the service with a newer yt-dlp), or when the library drive fails.
- **Audiobooks and spoken audio** (`audio`): collections named from folders and files, covers from
  Open Library or uploaded, played state.
- **Scheduled tasks** (`tasks`): intro / credits / recap detection (fingerprints and frame
  matching), chapter titles, episode stills, metadata refresh, database backups, cache cleanup.
- **Downloads** (`download`): file-host downloads (Rapidgator) into the library, with extraction and
  archive passwords; an inbox that watches the download folder and proposes a movie or episode for
  each finished file; the "Find download" search sites list.
- **Accounts** (`auth`, `activity`): local accounts and profiles, cookie login for web / desktop,
  long-lived tokens for the mobile apps, login rate limiting, watch history, the activity log.

Needs a full ffmpeg build on `PATH` (see Requirements). Tests: `npm test -w server`. Production
deploys are below under "Production on the server PC".

### `web/` — the web UI

React 18, Vite, Tailwind, zustand. Home, Movies, TV, Music, Audio, Search, Downloads, detail pages
(movie, series, episode, album, playlist, person, and TMDB titles not in the library), the video
player, the music and spoken-audio players, and the server's settings (libraries and who can see
them, Connect to Providers, Unmatched, Damaged, scheduled tasks, activity log, metadata sources,
downloader, search sites, playback, server, accounts). In development Vite serves it on `:5173` and proxies the API;
otherwise the server serves `web/dist` on `:18470` (rebuild `web/` after UI changes if you're
testing through `:18470`).

The player has two engines (`web/src/player/`):

- `htmlEngine.ts`: in a normal browser, a `<video>` element with direct play or the server's HLS
  (hls.js).
- `nativeEngine.ts`: inside the Kage desktop app, hands playback to mpv and makes the page
  see-through so the React controls draw over the video.

### `shared/` — `@media-ninja/shared`

The API types and a small token-based client, as TypeScript source with no build step. `web/` imports
it as a workspace; `kageamp/` and `kage-mobile/` use it through `file:../shared`. Change an API type
here and every client sees it.

### `desktop-electron/` — Kage desktop (Windows)

**This is the desktop app.** A frameless, see-through Electron window loads the web UI from the
server, and `mpv.exe` runs as a child window underneath it. Every file plays directly through mpv:
no transcoding, hardware decoding, and HDR goes out as HDR when Windows HDR is on. Also: tray icon,
playback settings (audio passthrough, subtitle placement), copied Rapidgator links sent to the page,
a right-click Cut / Copy / Paste menu.
**mpv ships inside the app; users install nothing.** For development, `npm run setup:desktop`
downloads a prebuilt `mpv.exe` (shinchiro's builds) into `vendor/mpv` (gitignored).
`npm run pack:desktop` downloads it too if it's missing, and copies `mpv.exe` and
`d3dcompiler_43.dll` into the installer (`resources\mpv\`). Details:
[desktop-electron/README.md](desktop-electron/README.md).

Not in the root npm workspaces; it has its own `package-lock.json`. Root scripts: `setup:desktop`,
`dev:desktop`, `dev:desktop:watch` (restarts the app when `desktop-electron/src/` changes),
`pack:desktop`.

### `kage-mobile/` — Kage for phones and tablets (movies and shows)

Expo (React Native) app for **video**: Home, Movies, TV, Search, Downloads, movie / show / person
pages with trailers, and a full-screen player. The layout is designed tablet first but works on
phones. It **direct plays** the original file from `/api/stream/<fileId>`, decoded on the device
by a native Kotlin module on Media3 / ExoPlayer (`modules/kage-player`). It can also download files
to the device and play them offline.

Android only for now. Because the UI is Expo, iPhone and iPad can be added without changing the
screens: `app.json` already has an iOS bundle ID with tablet support, and screens only import
`player/VideoSurface`. What's missing for iOS is a native player (`modules/kage-player/ios/`).
Details: [kage-mobile/README.md](kage-mobile/README.md).

### `kageamp/` — KageAmp (music and audiobooks)

Expo app for **music and spoken audio**, in the style of Plexamp: library browsing, playlists, radio
and mood stations, synced lyrics, audiobooks, now-playing screen, gapless playback, background /
lock-screen / Bluetooth / Android Auto playback, offline downloads. Audio runs in a native Kotlin
engine on AndroidX Media3 (`modules/audio-engine`).

Android only. The UI is Expo, but the audio engine is Kotlin only, so iOS would need a Swift
version of `modules/audio-engine`. Build with `npm run build:apk`; releases are signed with a key
kept in `~/.kageamp/` (back it up). Details: [kageamp/README.md](kageamp/README.md), roadmap in
[kageamp/PLAN.md](kageamp/PLAN.md).

Both mobile apps sit **outside** the root npm workspaces, each with its own lockfile: Expo needs
React 19, and `web/` is on React 18. Both sign in with a token (same accounts as the web app).

### `kage-tv/` — Kage for LG TVs (planned)

A packaged webOS app (`.ipk`) for movies and shows on a TV on the home network: Vite + React with
its own 10-foot UI, spatial navigation, and the `shared/` token client. Only the plan exists so
far: [kage-tv/PLAN.md](kage-tv/PLAN.md). Remote access and the security work it depends on:
[server/REMOTE-ACCESS-PLAN.md](server/REMOTE-ACCESS-PLAN.md).

### `scripts/` — production backend on the server PC

PowerShell scripts behind the `npm run server:*` commands (`backend-prod.ps1`), and
`tray/MediaNinjaTray.cs`, the small tray program that keeps the production server running (hidden
node, log file, restart after a crash). `pack.ps1` (`npm run pack`) zips server + web into
`release/` to run on another PC. The older `start-backend.ps1` / `install-backend-autostart.ps1`
predate the tray program.

### `desktop-electron-legacy/` — first Electron app (legacy)

Named `desktop/` until 2026-11-17. The first desktop app (electron-vite, built to `out/`, installer
in `release/`). It loaded the web UI and played through the browser's `<video>` element, using
direct play or the server's transcode, so no HDR and limited codec support. It could also start a
local server itself if none was running. Replaced by `desktop-electron/`. Nothing else in the repo
uses its code.

Kept for reference only, with no root scripts or VS Code tasks. It is still listed in the root
`workspaces` in `package.json`, so the root `npm install` still installs its Electron packages.
`desktop-electron-legacy/resources/kage-mark.svg` is the only vector copy of the Kage logo; move it
before deleting the folder.

### `desktop-qt-legacy/` — Qt + libmpv (abandoned)

An experimental C++ desktop app: Qt 6.8 with QtWebEngine for the UI and libmpv for playback
(Plex HTPC style). Dropped because QtWebEngine shows black squares and stale frames on NVIDIA GPUs
in every graphics mode. `desktop-electron/` keeps its design: the same `window.mediaNinja.player`
bridge API and mpv options. Kept for reference (build scripts in its own `scripts/`, history in
[PLAN.md](desktop-qt-legacy/PLAN.md)).

### Other files at the root

- `Dockerfile`, `docker-compose*.yml`, `Dockerfile.ffmpeg`: a container build for a Linux host.
  **Not used on the Windows server PC**, where the server runs natively with Windows ffmpeg. Kept
  as a reference.
- `release/`, `.cdp/`, `node_modules/`, `*.log`: build output, debugging screenshots, packages and
  logs. All gitignored.

## Requirements

- Node 20+
- ffmpeg and ffprobe on `PATH` (a full build with `zscale`, not `ffmpeg-static`)
- A [TMDB API key](https://www.themoviedb.org/settings/api) for movie and TV metadata
- Optional: the youtube-downloader service (Docker) for "Get album"; 7-Zip for archive extraction

## Run

```powershell
git clone https://github.com/Pacific-White-Knight/kage.git
cd kage
npm install
$env:TMDB_API_KEY = "your-key"
npm run dev
```

- API and (in production) the UI: `http://localhost:18470`
- Vite UI in development: `http://localhost:5173`

Open the Vite URL, create the first admin account, add a library folder, and scan.

```powershell
npm run setup:desktop      # once: the app's packages and the mpv player (vendor/mpv)
npm run dev:desktop        # the desktop app against http://127.0.0.1:18470
npm run dev:desktop:watch  # same, restarting when desktop-electron/src changes
npm run pack:desktop       # desktop-electron/dist/Kage-Setup-<version>.exe
```

The desktop app, **Kage**, is `desktop-electron/`: the web UI in Electron, with mpv playing every file directly underneath the player page (no transcoding; HDR goes out as HDR when Windows HDR is on). See [desktop-electron/README.md](desktop-electron/README.md). Set `MEDIA_NINJA_URL` to point it at another server or the Vite UI.

`desktop-electron-legacy/` and `desktop-qt-legacy/` are kept for reference only (see [What's in this repo](#whats-in-this-repo)).

## Production on the server PC

The backend runs by itself from `%LOCALAPPDATA%\MediaNinja\current` (started when you log in by the
"Media Ninja Server" task, restarted if it crashes), separate from the repo. Same data folder
(`%APPDATA%\media-ninja`) and port as the dev server, so only one runs at a time.

```powershell
npm run server:stop        # before developing; then npm run dev (or the VS Code dev task)
npm run server:deploy      # after testing: build, copy, restart (goes back if it won't start)
npm run server:rollback    # back to the previous version
npm run server:start       # start again without deploying
npm run server:status      # what's running, which version
```

The same steps are VS Code tasks ("Backend Dev · …", "Backend Production · …"). Details:
`scripts/backend-prod.ps1`.

## Production (Windows, another PC)

`npm run pack` builds a deployable tree (no git repo, no TypeScript):

- `release/media-ninja/` — run from here
- `release/media-ninja-0.1.0-win-x64.zip` — copy that file to another PC

The target machine still needs **Node 20+** and a **full ffmpeg** on `PATH`. Database, keys, and posters stay in `%APPDATA%\media-ninja`, not in the zip.

```powershell
npm run pack
Expand-Archive .\release\media-ninja-0.1.0-win-x64.zip -DestinationPath "$env:LOCALAPPDATA\MediaNinja"
cd $env:LOCALAPPDATA\MediaNinja
.\scripts\install-backend-autostart.ps1
```

That registers the logon task against the extracted copy, not the git checkout. Electron is a client of `http://127.0.0.1:18470` and is not inside this zip.

## Data

Library database, posters, and transcode temps live in `%APPDATA%\media-ninja` unless `MEDIA_NINJA_DATA` is set.
