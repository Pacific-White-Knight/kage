# Kage

A self-hosted media server for movies, TV, music, and audiobooks, with its own Windows desktop
app, Android video app, and Android music app. One Node process on your server PC owns the
library, the metadata, and ffmpeg; every app talks to it. Local accounts keep separate watch
history, and each library can be shared with everyone or only some accounts. Nothing needs to be
exposed to the internet: away from home, reach it over Tailscale.

Kage is a personal project, built and run on Windows. The server is plain Node and should run
elsewhere, but Windows is the only platform it's tested on, and the production scripts are
PowerShell.

> The project started as **Media Ninja**. Installs from then move over by themselves: the server's
> first start moves `%APPDATA%\media-ninja` to `%APPDATA%\Kage Server` (and `media-ninja.sqlite` to
> `kage.sqlite`), the old `MEDIA_NINJA_*` and `MN_*` environment variables still work, and the first
> `npm run server:deploy` replaces `%LOCALAPPDATA%\MediaNinja` and its "Media Ninja Server" logon task
> (delete that folder afterwards).

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Organizing your libraries](#organizing-your-libraries)
- [The apps](#the-apps)
- [Configuration](#configuration)
- [Scheduled tasks](#scheduled-tasks)
- [Remote access and security](#remote-access-and-security)
- [Running in production](#running-in-production)
- [Data and backups](#data-and-backups)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

## Features

- **Movies and TV**: scanning and matching against TMDB (Fix match, bulk match, Unmatched and
  Damaged lists), OMDb ratings, cast and person pages, collections, trailers, multiple versions of
  a title, "more like this", and pages for titles that aren't in your library yet.
- **Playback**: direct play of the original file wherever possible (mpv in the desktop app,
  ExoPlayer on Android), with transcoding / HLS for browsers that can't play it. Intro, credits,
  recap and preview detection with skip buttons, chapter titles, subtitles, a post-play screen,
  and resume across devices. HDR goes out as HDR in the desktop app.
- **Music**: albums, artists, playlists, radio (track, album, artist, mix and mood stations),
  similar artists, synced lyrics (from tags or LRCLIB), loudness leveling (ReplayGain tags, or
  measured with EBU R128), and soundtrack albums linked to their films.
- **Get album**: queue an album (track list from Deezer) or a YouTube playlist. Tracks are fetched
  as audio through a separate youtube-downloader service, tagged, filed into a music library and
  scanned. A movie's page suggests its soundtrack and can fetch it the same way.
- **Audiobooks and spoken audio**: books, old-time radio and comedy albums as collections, with
  covers from Open Library (or uploaded) and a played position per part. A script imports Audible
  books downloaded with Libation, split into one file per chapter.
- **Downloads**: file-host downloads (Rapidgator) with archive extraction and saved archive
  passwords, an inbox that proposes where each finished movie or episode belongs, and "Find
  download" links to search sites you configure.
- **Accounts**: admin and member profiles ("Who is watching?"), per-library access, cookie login
  for the web and desktop apps, long-lived tokens for the mobile apps, login rate limiting, and an
  activity log.
- **Offline**: both Android apps can download to the device and play without a connection.

## Quick start

### Requirements

- **Node 20+**
- **ffmpeg and ffprobe**, a *full* build: Kage downloads its own when it needs to (next step).
- **A TMDB API key** (free): <https://www.themoviedb.org/settings/api>. Needed for movie and TV
  metadata; music and audiobooks work without it.
- Optional: an **OMDb API key** for IMDb / Rotten Tomatoes ratings, **7-Zip** for extracting
  downloaded archives, and the **youtube-downloader** service (yt-dlp in Docker) for "Get album".

### Install ffmpeg

The server uses ffmpeg for scanning, transcoding and intro / credits detection, and needs a full
build: HDR tone-mapping uses the `zscale` filter and intro detection uses chromaprint, which
smaller builds (including the `ffmpeg-static` npm package) leave out.

**You don't have to install it.** When the server finds no full ffmpeg, it downloads
[Jellyfin's portable ffmpeg](https://github.com/jellyfin/jellyfin-ffmpeg) for its OS (Windows,
macOS, Linux; x64 and arm64), checks it against the checksum pinned in
`server/src/ffmpeg/ffmpeg-builds.ts`, and keeps it in the data folder under `ffmpeg/<version>`.
That takes a minute or so the first time; **Settings → Server** shows the progress, and **Try
again** if it failed. An ffmpeg set with `FFMPEG_PATH`, or a full one on `PATH`, is used instead.
`KAGE_FFMPEG_DOWNLOAD=0` turns the download off; the Docker image brings its own.

To use your own, on Windows install the gyan.dev full build:

```powershell
winget install --id Gyan.FFmpeg -e
```

Then open a **new** terminal (so it picks up the updated `PATH`) and check that both are found:

```powershell
ffmpeg -version
ffprobe -version
```

Without winget: download `ffmpeg-release-full.7z` from <https://www.gyan.dev/ffmpeg/builds/>,
extract it anywhere, and add its `bin` folder to your `PATH` (or set `FFMPEG_PATH` and
`FFPROBE_PATH` to the two `.exe` files). On Linux, use a distribution build with `zscale` and
chromaprint, such as `jellyfin-ffmpeg`.

The server looks for ffmpeg when it starts, so restart it after installing. **Settings → Server**
shows which one it uses. "Found, without chromaprint" means intro detection can't compare
episodes' audio and relies only on chapters and black frames, so it finds far fewer intros.

### Install and run

```powershell
git clone https://github.com/Pacific-White-Knight/kage.git
cd kage
npm install
npm run dev
```

`npm run dev` starts the server on `http://localhost:18470` and the web UI (Vite, with hot reload)
on `http://localhost:5173`.

### First run

1. Open `http://localhost:5173` and create the first **admin** account. (Setup is only accepted
   from the local machine or a private network address.)
2. **Settings → Metadata sources**: paste your TMDB key and press Test. Add an OMDb key if you
   have one.
3. **Settings → Libraries**: add a folder, choose its type (see below) and scan.
4. **Settings → Accounts**: add member profiles for other people, and choose in Libraries who can
   see each library.

To run the built UI from the server alone (no Vite), use `npm run build` then `npm start` and
open `http://localhost:18470`.

## Organizing your libraries

Each library is a folder with one type:

| Type | Contents | Scanned files |
| --- | --- | --- |
| **Movies** | One movie per file or folder | Video |
| **TV** | One folder per show | Video |
| **Music** | Albums | Audio |
| **Mixed** | Movies, shows and music together; each file is classified when scanned | Video and audio |
| **Audio** | Audiobooks, old-time radio, comedy albums: one folder per collection | Audio |

Video: `.mkv .mp4 .m4v .avi .mov .wmv .ts .m2ts .webm .mpg .mpeg .iso`.
Audio: `.mp3 .flac .m4a .m4b .aac .ogg .opus .wav .wma .aiff .alac .ape`.
Hidden folders, `extras`, `featurettes`, `@eaDir` and `#recycle` are skipped.

**Movies**: put the title and year in the file or folder name. Release-name clutter
(resolution, codec, group tags in brackets) is ignored.

```
Movies/
  Dune Part Two (2024)/Dune Part Two (2024).mkv
  Blade.Runner.1982.Final.Cut.2160p.UHD.mkv
  Heat (1995)/VIDEO_TS/VTS_01_1.vob     # a generic file name takes the folder's title
```

**TV**: one folder per show (add the year if there are several shows with that name), with
episodes numbered `S01E02`, `1x02` or `Season 1 Episode 2`. Season folders (`Season 1`,
`Specials`, `S01`) and disc folders (`Disc 2`, `Volume 1`) are optional. Multi-episode files
(`S01E01-E02`) and year-numbered seasons (`S1937E13`) work too.

```
TV/
  Star Trek The Next Generation (1987)/
    Season 01/
      Star Trek TNG S01E03 - The Naked Now.mkv
```

**Music**: tags come first (artist, album, title, track and disc number, year, genre, embedded
cover); folder names fill in what's missing. `Artist/Album/NN - Title.ext` is the safe layout.
Multi-disc albums can be one folder or `CD1` / `Disc 2` folders.

**Audio**: one folder per book or series, named from folders and file names (tags on spoken audio
are too unreliable to trust). Parts play in natural order ("Part 2" before "Part 10"). The cover
comes from an image in the folder or the files' embedded art, else from Open Library; you can also
upload one.

Files that don't match show up in **Settings → Unmatched**, where you can match them by hand or in
bulk. **Fix match** on any title re-points it. Files ffprobe can't read show up under
**Damaged**.

## The apps

| App | Platform | What it is | Docs |
| --- | --- | --- | --- |
| Web UI | Any browser | The full UI, including all server settings | [web/](web/) |
| **Kage** desktop | Windows | The web UI in Electron, with mpv playing every file directly | [desktop-electron/README.md](desktop-electron/README.md) |
| **Kage** mobile | Android (iOS later) | Movies and TV for phones and tablets; direct play with ExoPlayer, downloads | [kage-mobile/README.md](kage-mobile/README.md) |
| **KageAmp** | Android | Music and audiobooks, Plexamp style; Android Auto, offline | [kageamp/README.md](kageamp/README.md) |
| **Kage** TV | Browser at `/tv`, desktop Big Picture | The 10-foot UI (remote, gamepad); packaged webOS / Tizen apps planned | [kage-tv/PLAN.md](kage-tv/PLAN.md) |

**Desktop** (Windows): `npm run setup:desktop` once (installs its packages and downloads mpv),
then `npm run dev:desktop` to run it, or `npm run pack:desktop` to build
`desktop-electron/dist/Kage-Setup-<version>.exe`. mpv ships inside the installer, so users install
nothing else. No server address is built in: on first launch the app uses a server running on the
same PC, else lists the Kage servers that answer on the local network (UDP 18471, see
`server/src/config/discovery.ts`), or takes a typed address. It remembers the choice, and follows a
server it found on the network to a new IP. Settings > Server > Change server (or the app's tray
menu) picks another. `KAGE_URL` overrides all of this for development. Every file plays
directly through mpv with hardware decoding; HDR goes out as HDR when Windows HDR is on.

**Mobile apps** (Android): build an APK with `npm run build:apk` in `kage-mobile/` or `kageamp/`
(JDK 17 and the Android SDK; details in each app's README), install it, and enter the server
address (`http://<server-ip>:18470`) and your account on first launch. Both apps keep their own
session, so signing out of one doesn't sign out the other.

**Prebuilt downloads.** [GitHub releases](../../releases/latest) hold the newest build of each
app: `Kage-Server-Setup.exe` (the server, see [Kage Server installer](#kage-server-installer)),
`Kage-Setup.exe` (desktop), `KageAmp.apk` and `Kage.apk`. The
[Release apps](.github/workflows/release.yml) workflow builds an app when a push to `main` changes
it (or when it's run by hand from the Actions tab) and keeps only the newest release. Desktop
builds are numbered `<major>.<minor>.<run>`. Android builds use the minutes since 1970 as their
version code, so each one installs over the last (local `npm run build:apk` builds stamp the
current minute too). The Android builds need the release key as organization secrets (listed at
the top of the workflow). They run on Kage's own runners, two Docker containers on the home PC
([ci/android-runner/](ci/android-runner/README.md): how to start, register and update them); a
manual run can use GitHub's runners instead.

**Updates.** The server reads the newest release's `versions.json` every 6 hours
(`server/src/updates/`); `KAGE_UPDATE_FEED` points it at another release folder and
`KAGE_UPDATE_CHECK=0` turns the check off.
- **Server:** Settings > Server shows its version and the newest one. A server from the Kage Server
  installer updates itself: **Install update** downloads the installer (checked against its SHA-256),
  waits until nothing is playing, recording or about to record (**Install now** skips the wait),
  then runs it silently; the tray app stops and starts the server around it. The next start notes
  in the activity log whether it took. A server run from source (`npm run server:deploy`) or in
  Docker only says that a release is newer.
- **Apps:** they update from the server, not from GitHub, so devices that reach it over the LAN or
  Tailscale need nothing else. `GET /api/updates/apps` lists the newest versions, and
  `/api/updates/apps/<app>/download` serves the file from a copy the server fetches once. The
  desktop app downloads a newer installer in the background, then asks to restart when nothing is
  playing (or from its tray menu) and installs silently. The Android apps show an update banner;
  **Update** downloads the APK and opens Android's installer, which asks once for permission to
  install apps from Kage. Development runs of the desktop app don't update.

## Configuration

Everything is set from the web UI (admin only) and saved by the server in the
[data folder](#data-and-backups). There's no config file to write by hand and no `.env` file.

The first time it starts, the server creates `config.json` with empty values:

```json
{ "port": 18470, "tmdbApiKey": "", "omdbApiKey": "", "ffmpegPath": "", "ffprobePath": "" }
```

- **API keys**: **Settings → Metadata sources** writes `tmdbApiKey` / `omdbApiKey`. Saved keys
  are never sent back to the browser in full; the UI shows them masked.
- **File-host accounts, archive passwords, download folders and search sites**: **Settings →
  Downloader** and **Settings → Search sites**, saved in `downloads.json`.

Environment variables override `config.json`. They're meant for containers and one-off runs: a
variable set in a PowerShell window only lasts for that window, and the production logon task
doesn't see it, so for a normal install use Settings. (The Metadata sources page shows whether the
TMDB key comes from the environment or the file.)

| Variable | Default | What it does |
| --- | --- | --- |
| `TMDB_API_KEY`, `OMDB_API_KEY` | from `config.json` | Metadata keys |
| `KAGE_PORT` | `18470` | Server port |
| `KAGE_DATA` | `%APPDATA%\Kage Server` | Data folder |
| `FFMPEG_PATH`, `FFPROBE_PATH` | full one on `PATH`, else Kage's own | ffmpeg binaries |
| `KAGE_FFMPEG_DOWNLOAD` | on | `0`: don't download Kage's own ffmpeg |
| `KAGE_YOUTUBE_DOWNLOADER_URL` | `http://localhost:3501` | youtube-downloader service for "Get album" |
| `KAGE_SCAN_CONCURRENCY` | `8` | Files probed at once while scanning (max 32) |
| `KAGE_FFMPEG_CONCURRENCY` | from CPU count | ffmpeg analysis jobs at once (max 32) |
| `KAGE_GPU_UNITS` | `16` | GPU decode budget for detection, in 1080p streams (a 4K stream counts 4) |
| `KAGE_URL` | (none) | Desktop app only: always open this server (development); otherwise it finds one or asks |
| `KAGE_DISCOVERY` | on | `off`: the server doesn't answer the apps' network search (UDP 18471) |

The names from before the rename (`MEDIA_NINJA_*`, `MN_*`) still work.

## Scheduled tasks

**Settings → Scheduled** lists the background tasks. Each can be turned on or off, set to
nightly, weekly or monthly, or run now.

| Task | Default | What it does |
| --- | --- | --- |
| Generate episode images | Nightly | Grabs a frame for episodes TMDB has no image for |
| Detect intros | Nightly | Enables Skip intro (audio fingerprints across a season) |
| Detect credits | Nightly | Starts Up next when the credits roll |
| Detect recaps and previews | Off | Enables Skip recap / Skip preview; reads whole episodes, so it's slow |
| Refresh metadata | Weekly | Airing shows weekly, everything else every 6 months |
| Back up database | Nightly | Keeps the last 7 backups in the data folder |

Music loudness is measured in the background on its own (new tracks are picked up every 30
minutes).

## Remote access and security

Kage is meant for a home network. **Don't port-forward it to the internet.** To reach it from
elsewhere, put the server PC and your devices on [Tailscale](https://tailscale.com) and use the
server's Tailscale address in the apps. Tailscale encrypts the traffic, so plain `http://` is
fine.

What the server already does: admin profiles need a password to switch into, login and setup are
rate limited (5 per minute per address and per account), first-run setup only works from the local
machine or a private / Tailscale address, cross-origin requests only get credentials from the
server's own origin, and image paths are checked against path traversal.

Also worth doing: allow port 18470 only on Private networks in Windows Firewall, and back up the
data folder. The full plan, including sharing the server with a Tailscale user outside your
tailnet and the session work still to do: [server/REMOTE-ACCESS-PLAN.md](server/REMOTE-ACCESS-PLAN.md).

## Running in production

### On the server PC (Windows)

The production server runs from its own copy in `%LOCALAPPDATA%\Kage Server\current`, separate from
the repo. A small tray program started by the "Kage Server" logon task keeps it running
(hidden node, log file, restart after a crash). Production and development use the same data folder
and port, so only one runs at a time.

```powershell
npm run server:stop        # before developing; then npm run dev
npm run server:deploy      # after testing: build, copy, restart (rolls back if it won't start)
npm run server:rollback    # back to the previous version
npm run server:start       # start again without deploying
npm run server:status      # what's running, which version
```

The same steps are VS Code tasks ("Backend Dev · …", "Backend Production · …"). Details:
`scripts/backend-prod.ps1`.

### Kage Server installer

`Kage-Server-Setup.exe` (from the releases, or `npm run pack:server`, which needs Inno Setup 6)
installs the server for the current Windows user, no admin needed, in
`%LOCALAPPDATA%\Programs\Kage Server`. It brings its own Node, and downloads ffmpeg the first time it starts
([Install ffmpeg](#install-ffmpeg)); the tray icon says if that fails. The tray app starts
at sign-in, keeps the server running, opens Kage when clicked, and its menu lists this PC's current
addresses for the phone apps (click one to copy it). The desktop app finds the server by itself.
Windows asks once whether to let it through the firewall: allow **Private networks**. Data stays in
`%APPDATA%\Kage Server`, also after uninstalling. Don't install it on the PC that runs
`npm run server:deploy`: both use the same port and data folder.

### Kage Server for Mac

`Kage-Server.dmg` (from the releases) holds **Kage Server.app**, for Apple silicon Macs with
macOS 14 or later, signed and notarized. Open it and drag the app to Applications, then open it
there. It lives in the menu bar (no Dock icon): its menu opens Kage, lists the Mac's addresses for
the phone apps (click one to copy it), restarts or stops the server, and turns **Start at login**
on or off (on after the first start). Like the Windows server, it brings its own Node, downloads
ffmpeg the first time, and updates itself from Settings → Server. Data is in
`~/Library/Application Support/Kage Server`, and the log in its `logs` folder (**Show log** in the
menu). macOS asks once each before the server reads library folders in Desktop, Documents,
Downloads, external drives or network shares, and before it looks for devices on the network:
allow them.

To build it on a Mac (Xcode command line tools, Node 24): `bash scripts/mac/pack-server-mac.sh`.
Without the signing secrets it's signed ad hoc and runs on that Mac only. The release workflow
builds the signed one on the organization's Mac runner; `.github/workflows/mac-check.yml` builds
and checks it on every push to the Mac branches.

### On another Windows PC (zip)

`npm run pack` builds a deployable folder and zip (no git repo, no TypeScript) in `release/`:

```powershell
npm run pack
# copy release\kage-<version>-win-x64.zip to the other PC, then:
Expand-Archive .\kage-<version>-win-x64.zip -DestinationPath "$env:LOCALAPPDATA\Kage Server"
cd "$env:LOCALAPPDATA\Kage Server"
.\scripts\install-backend-autostart.ps1
```

The target PC needs Node 20+; the server downloads ffmpeg itself ([Install ffmpeg](#install-ffmpeg)). That registers the logon task against
the extracted copy. Data stays in that PC's `%APPDATA%\Kage Server`; the zip holds none.

### Docker (Linux, unmaintained)

`Dockerfile` and `docker-compose.yml` build a Linux image (data in a `/data` volume, keys from
`TMDB_API_KEY` / `OMDB_API_KEY`, library folders mounted read-only at the same paths you enter in
Settings). `Dockerfile.ffmpeg` and `docker-compose.ffmpeg*.yml` are an older ffmpeg-only container.
None of these are used or tested; treat them as a starting point.

## Data and backups

Everything the server writes lives in `%APPDATA%\Kage Server` (or `KAGE_DATA`):

| Path | Contents |
| --- | --- |
| `kage.sqlite` | The library database: titles, files, accounts, watch history |
| `config.json`, `downloads.json` | Settings, **including API keys and file-host passwords** |
| `backups/` | Nightly database backups (last 7) |
| `images/`, `image-cache/` | Posters, artwork, episode stills, resized images |
| `fingerprints/`, `audio-cache/` | Intro / credits detection data (`audio-cache` can grow large) |
| `transcode/` | Temporary transcodes, deleted after playback |
| `downloads/` | Default download folder |
| `logs/` | Server logs |

Back up this folder; the repo holds no data. Keep it private: it contains keys and passwords.

Scanning only reads your media folders; artwork and analysis go to the data folder. New files are
written into library folders only by downloads, the inbox and "Get album". Deleting a title from
the UI moves its files (and their subtitle / artwork sidecars) to the Windows Recycle Bin, and
refuses on drives that have no Recycle Bin rather than deleting for good.

## Development

### Repository layout

| Folder | What it is | Status |
| --- | --- | --- |
| [`server/`](server/) | The backend: NestJS + TypeORM on SQLite (`better-sqlite3`) | Active |
| [`web/`](web/) | The web UI: React 18, Vite, Tailwind, zustand. Also the UI inside the desktop app | Active |
| [`shared/`](shared/) | `@kage/shared`: API types and a token API client, TypeScript source with no build step | Active |
| [`desktop-electron/`](desktop-electron/) | **Kage** for Windows: Electron + mpv | Active: **the** desktop app |
| [`kage-mobile/`](kage-mobile/) | **Kage** for Android phones and tablets: Expo + a Kotlin ExoPlayer module | Active |
| [`kageamp/`](kageamp/) | **KageAmp**: Expo + a Kotlin Media3 audio engine | Active |
| [`kage-tv/`](kage-tv/) | LG webOS TV app | Plan only |
| [`scripts/`](scripts/) | PowerShell production scripts and the tray program (`tray/KageServer.cs`) | Active |
| [`ci/android-runner/`](ci/android-runner/) | The self-hosted GitHub Actions runners (Docker) that build the Android apps | Active |
| [`desktop-electron-legacy/`](desktop-electron-legacy/) | First Electron app (played through `<video>`, no mpv) | Reference only |
| [`desktop-qt-legacy/`](desktop-qt-legacy/) | Qt 6 + libmpv desktop app, dropped over QtWebEngine rendering bugs on NVIDIA | Reference only |

The root npm workspaces are `server`, `web`, `shared` and `desktop-electron-legacy`. The desktop and
mobile apps sit outside them with their own lockfiles (Expo needs React 19; `web/` is on React 18)
and use `shared/` through `file:../shared`. Change an API type in `shared/` and every client sees
it.

### Server modules (`server/src/`)

- `library`, `scan`: library folders, scanning, matching, TMDB pages for titles not in the
  library, person credits.
- `access`: per-library access. A title is hidden from a member when all its files are in
  libraries they can't see.
- `metadata`: TMDB, OMDb, MusicBrainz, image cache.
- `playback`, `ffmpeg`: range-request streaming (direct play) and transcode / HLS.
- `trailer`: a server-hosted YouTube embed page (`youtube-nocookie.com` only, strict CSP), framed by
  the web UI and opened in a WebView by kage-mobile.
- `music`: the music API, radio and moods, similar artists (Deezer), lyrics (tags or LRCLIB),
  loudness, soundtrack linking and suggestions (Deezer, Wikidata).
- `music-download`: the "Get album" queue. It pauses by itself when the youtube-downloader service
  is down (and resumes when it's back), when YouTube refuses it, or when the library drive fails.
- `audio`: spoken-audio collections and covers (Open Library).
- `tasks`: scheduled tasks; intro / credits / recap detection (fingerprints and frame matching).
- `download`: file-host downloads, extraction, the inbox, search sites.
- `auth`, `activity`: accounts, sessions, rate limiting, the activity log.
- `livetv`: Live TV sources and guides, the stream relay and remux, and the recorder.
- `updates`: the newest release, the server's self-update, and the apps' updates (see
  [Updates](#the-apps)).

### Web player engines (`web/src/player/`)

- `htmlEngine.ts`: in a browser, a `<video>` element with direct play or the server's HLS (hls.js).
- `nativeEngine.ts`: in the desktop app, hands playback to mpv and makes the page see-through so
  the React controls draw over the video (`window.kage.player` bridge).

### Commands

```powershell
npm run dev                # server (watch mode) + Vite
npm run build              # server and web
npm run lint               # server and web
npm test -w server         # server tests (node:test)
npm run dev:desktop        # desktop app against http://127.0.0.1:18470
npm run dev:desktop:watch  # same, restarting when desktop-electron/src changes
npm run pack:desktop       # Windows installer
```

Audible import (from `server/`):
`node scripts/libation-import.mjs [--dry-run] [--books <Libation Books folder>] [--dest <Audio library folder>]`.

The repo includes VS Code tasks (`.vscode/tasks.json`) for all of the above, the KageAmp and
kage-mobile builds, and production deploys.

## Troubleshooting

- **"TMDB API key is not set"**: add it in Settings → Metadata sources (or set `TMDB_API_KEY`).
- **ffmpeg not found, or HDR / tone-mapping errors**: Settings → Server shows which ffmpeg the
  server uses, and why its own download failed (**Try again**). Or install a full build
  ([Install ffmpeg](#install-ffmpeg)) and put it on `PATH`, or set `FFMPEG_PATH` / `FFPROBE_PATH`.
- **Port 18470 already in use**: the production server is probably running; `npm run server:stop`
  before `npm run dev`.
- **UI changes don't show on `:18470`**: that port serves the built `web/dist`; run
  `npm run build -w web`, or use the Vite UI on `:5173`.
- **The desktop app starts as plain Node from a VS Code terminal**: VS Code sets
  `ELECTRON_RUN_AS_NODE`; use `npm run dev:desktop`, which clears it.
- **A file isn't recognized**: check its name against
  [Organizing your libraries](#organizing-your-libraries), then match it in Settings → Unmatched.
- **A scan didn't remove missing files**: when many files vanish from one folder at once (50+, or a
  quarter of it), the scan assumes a disconnected or remapped drive and removes nothing. Reconnect
  the drive, or fix the library path.
- **"Get album" is paused**: the youtube-downloader service isn't running, or YouTube is refusing
  its yt-dlp version (rebuild the service with a newer yt-dlp). The queue resumes by itself once the
  service answers again.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. Metadata and artwork also
come from OMDb, MusicBrainz, Deezer, Wikidata, Open Library and LRCLIB.

Playback is built on [mpv](https://mpv.io) (the desktop installer bundles a
[shinchiro build](https://github.com/shinchiro/mpv-winbuild-cmake), GPL),
[ffmpeg](https://ffmpeg.org), [AndroidX Media3 / ExoPlayer](https://github.com/androidx/media) and
[hls.js](https://github.com/video-dev/hls.js).
