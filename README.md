# Media Ninja

A home media server for movies, TV, and music. One Nest process on this PC owns the library, metadata, and ffmpeg. Local accounts keep separate watch history. Away from home, reach it with Tailscale.

## What's in this repo

One server, one shared API package, and several clients that talk to it. The brand name for the
apps is **Kage**.

| Folder | What it is | Status |
| --- | --- | --- |
| [`server/`](server/) | The backend (NestJS + SQLite). Everything else talks to it. | Active |
| [`web/`](web/) | The web UI (React 18 + Vite). Also the UI inside the desktop app. | Active |
| [`shared/`](shared/) | API types + a token-based API client, used by `web/` and both mobile apps. | Active |
| [`desktop-electron/`](desktop-electron/) | **Kage** for Windows: the web UI in Electron, with mpv playing video directly. | Active: **the** desktop app |
| [`kage-mobile/`](kage-mobile/) | **Kage** for phones and tablets: movies and shows. Expo + native ExoPlayer. | Active, Android (iOS later) |
| [`kageamp/`](kageamp/) | **KageAmp**: music-only app, Plexamp style. Expo + native Media3 audio engine. | Active, Android |
| [`scripts/`](scripts/) | Windows scripts to run the backend in production on this PC. | Active |
| [`desktop-electron-legacy/`](desktop-electron-legacy/) | The first Electron app. Plays through the browser's `<video>`, no mpv. | Legacy, reference only |
| [`desktop-qt-legacy/`](desktop-qt-legacy/) | C++ Qt 6 + libmpv desktop app. | Abandoned, reference only |

### `server/` — the backend

NestJS + TypeORM on SQLite (`better-sqlite3`), on port **18470**. In production it also serves the
built `web/dist`, so one port serves both the API and the UI. Data lives in `%APPDATA%\media-ninja`.

What it owns (one folder per module in `server/src/`):

- **Libraries and scanning** (`library`, `scan`): library folders, file scanning, matching files to
  movies / shows / episodes.
- **Metadata** (`metadata`): TMDB for movies and TV, OMDb ratings, MusicBrainz for music, image cache.
- **Playback** (`playback`, `ffmpeg`): range-request streaming of the original file (direct play) and
  ffmpeg transcode / HLS for browsers that can't play the file.
- **Music and audiobooks** (`music`, `audio`): the music API the apps use; audiobooks, with covers
  from Open Library.
- **Scheduled tasks** (`tasks`): intro / credits detection (fingerprints and frame matching),
  chapter titles, episode stills, metadata refresh, database backups.
- **Downloads** (`download`): file-host downloads (Rapidgator) into the library, with extraction.
- **Accounts** (`auth`, `activity`): local accounts, cookie login for web / desktop, long-lived tokens
  for the mobile apps, watch history, the activity log.

Needs a full ffmpeg build on `PATH` (see Requirements). Production deploys are below under
"Production on this PC".

### `web/` — the web UI

React 18, Vite, Tailwind, zustand. Movies, TV, music, the player, and the server's settings
(libraries, tasks, metadata sources, accounts). In development Vite serves it on `:5173` and
proxies the API; otherwise the server serves `web/dist` on `:18470` (rebuild `web/` after UI changes
if you're testing through `:18470`).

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
playback settings (audio passthrough, subtitle placement), copied Rapidgator links sent to the page.
**mpv ships inside the app; users install nothing.** For development, `npm run setup:desktop`
downloads a prebuilt `mpv.exe` (shinchiro's builds) into `vendor/mpv` (gitignored).
`npm run pack:desktop` downloads it too if it's missing, and copies `mpv.exe` and
`d3dcompiler_43.dll` into the installer (`resources\mpv\`). Details:
[desktop-electron/README.md](desktop-electron/README.md).

Not in the root npm workspaces; it has its own `package-lock.json`. Root scripts: `setup:desktop`,
`dev:desktop`, `pack:desktop`.

### `kage-mobile/` — Kage for phones and tablets (movies and shows)

Expo (React Native) app for **video**: Home, Movies, TV, Search, Downloads, and a full-screen
player. The layout is designed tablet first but works on phones. It **direct plays** the original
file from `/api/stream/<fileId>`, decoded on the device by a native Kotlin module on
Media3 / ExoPlayer (`modules/kage-player`). It can also download files to the device and play them
offline.

Android only for now. Because the UI is Expo, iPhone and iPad can be added without changing the
screens: `app.json` already has an iOS bundle ID with tablet support, and screens only import
`player/VideoSurface`. What's missing for iOS is a native player (`modules/kage-player/ios/`).
Details: [kage-mobile/README.md](kage-mobile/README.md).

### `kageamp/` — KageAmp (music)

Expo app for **music only**, in the style of Plexamp: library browsing, now-playing screen, gapless
playback, background / lock-screen / Bluetooth / Android Auto playback, offline downloads. Audio
runs in a native Kotlin engine on AndroidX Media3 (`modules/audio-engine`).

Android only. The UI is Expo, but the audio engine is Kotlin only, so iOS would need a Swift
version of `modules/audio-engine`. Build with `npm run build:apk`; releases are signed with a key
kept in `~/.kageamp/` (back it up). Details: [kageamp/README.md](kageamp/README.md), roadmap in
[kageamp/PLAN.md](kageamp/PLAN.md).

Both mobile apps sit **outside** the root npm workspaces, each with its own lockfile: Expo needs
React 19, and `web/` is on React 18. Both sign in with a token (same accounts as the web app).

### `scripts/` — production backend on this PC

PowerShell scripts behind the `npm run server:*` commands (`backend-prod.ps1`), and
`tray/MediaNinjaTray.cs`, the small tray program that keeps the production server running (hidden
node, log file, restart after a crash). `pack.ps1` (`npm run pack`) zips server + web into
`release/` to run on another PC. The older `start-backend.ps1` / `install-backend-autostart.ps1`
predate the tray program.

### `desktop-electron-legacy/` — first Electron app (legacy)

Named `desktop/` until 2026-11-17. The first desktop app (electron-vite, built to `out/`, installer
in `release/`). It
loaded the web UI and played through the browser's `<video>` element, using direct play or the
server's transcode, so no HDR and limited codec support. It could also start a local server itself
if none was running. Replaced by `desktop-electron/`. Nothing else in the repo uses its code.

Kept for reference only, with no root scripts or VS Code tasks. It is still listed in the root
`workspaces` in `package.json`, so the root `npm install` still installs its Electron packages.
`desktop-electron-legacy/resources/kage-mark.svg` is the only vector copy of the Kage logo; move it before deleting
the folder.

### `desktop-qt-legacy/` — Qt + libmpv (abandoned)

An experimental C++ desktop app: Qt 6.8 with QtWebEngine for the UI and libmpv for playback
(Plex HTPC style). Dropped because QtWebEngine shows black squares and stale frames on NVIDIA GPUs
in every graphics mode. `desktop-electron/` keeps its design: the same `window.mediaNinja.player`
bridge API and mpv options. Kept for reference (build scripts in its own `scripts/`, history in
[PLAN.md](desktop-qt-legacy/PLAN.md)).

### Other files at the root

- `Dockerfile`, `docker-compose*.yml`, `Dockerfile.ffmpeg`: a container build for a Linux host.
  **Not used on this PC**, where the server runs natively with Windows ffmpeg. Kept as a reference.
- `release/`, `.cdp/`, `node_modules/`, `*.log`: build output, debugging screenshots, packages and
  logs. All gitignored.

## Requirements

- Node 20+
- ffmpeg and ffprobe on `PATH` (a full build with `zscale`, not `ffmpeg-static`)
- A [TMDB API key](https://www.themoviedb.org/settings/api) for movie and TV metadata

## Run

```powershell
cd path\to\kage
npm install
$env:TMDB_API_KEY = "your-key"
npm run dev
```

- API and (in production) the UI: `http://localhost:18470`
- Vite UI in development: `http://localhost:5173`

Open the Vite URL, create the first admin account, add a library folder, and scan.

```powershell
npm run setup:desktop    # once: the app's packages and the mpv player (vendor/mpv)
npm run dev:desktop      # the desktop app against http://127.0.0.1:18470
npm run pack:desktop     # desktop-electron/dist/Kage-Setup-<version>.exe
```

The desktop app, **Kage**, is `desktop-electron/`: the web UI in Electron, with mpv playing every file directly underneath the player page (no transcoding; HDR goes out as HDR when Windows HDR is on). See [desktop-electron/README.md](desktop-electron/README.md). Set `MEDIA_NINJA_URL` to point it at another server or the Vite UI.

`desktop-electron-legacy/` and `desktop-qt-legacy/` are kept for reference only (see [What's in this repo](#whats-in-this-repo)).

## Production on this PC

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
