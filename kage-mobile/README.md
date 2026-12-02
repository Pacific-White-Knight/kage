# kage-mobile

Kage's phone and tablet app for **movies and shows**. Music is the separate KageAmp app
(`../kageamp`).

Android first; iPhone and iPad come later. The app is laid out so iOS can be added without changing
the screens.

## What it does now

The browsing app follows the KageMobile design (`KageMobile.dc.html`, tablet first):

- Signs in to your server with a token (same login as KageAmp; each app has its own session).
- Bottom tabs: Home, Movies, TV, Search, Downloads (a gold dot while something downloads). The avatar
  menu opens Settings, goes offline / online, switches profile and signs out.
- Home: Continue watching hero and row (⋮: resume, start over, mark watched, remove, with Undo),
  recently added movies and TV.
- Movies (server-side filters, facet counts, sort, paged) and TV (filtered on the device).
- Movie and show pages: versions, watched, trailer, seasons and episodes, cast, more like this; admins
  get Refresh metadata and Unmatch.
- Search: recent searches, genres, people / movies / TV results.
- Downloads to the tablet and offline mode (below).
- Settings, device things only: Downloads (quality, Wi-Fi only, remove watched episodes, storage)
  and Account (server, who's signed in, switch profile, sign out). The server's own settings
  (libraries, tasks, metadata sources, accounts) stay in the web and desktop apps.
- Not built yet, shown with SOON: 1080p / 720p downloads (the server has no convert-to-file yet),
  your star ratings, the metadata editor and Fix match.
- Full-screen landscape player with **direct play**:
  - The phone streams the original file from `/api/stream/<fileId>` (HTTP range requests) and
    decodes it itself; the server converts nothing. A downloaded file plays from the tablet
    ("On this tablet" in the title bar; Quality shows "Downloaded · Original").
  - The resume point is saved every 10 s and when you leave the player.

## Downloads and offline mode

What can be downloaded: a movie (the version picked in the version menu, else the one already on
the tablet, else the best), an episode (its first file), a season or a whole show (each episode's
first file). Only the original file, as the server has it.

**Engine** (`modules/kage-player`, Kotlin, Media3 1.9.0's offline stack):

- `KageDownloads.kt`: one `DownloadManager` (one download at a time, 5 retries) writing into a
  `SimpleCache` (no eviction) in app-specific storage: `getExternalFilesDir(null)/downloads`
  (`filesDir` if there's none). No storage permission; it goes when the app is uninstalled. The
  index is Media3's own database (`StandaloneDatabaseProvider`).
- Requests are `DownloadRequest(id = fileId, uri = <server>/api/stream/<fileId>, customCacheKey =
  fileId)`. HTTP carries `Authorization: Bearer <token>`, and stream URLs are re-aimed at the current
  server address, both read from SharedPreferences (`configure(serverUrl, token)`, called by the
  session at start, sign-in and sign-out), so the service runs without JS.
- `KageDownloadService.kt`: the foreground `DownloadService` (`dataSync`) with Media3's progress
  notification; "Downloaded …" / "Download failed" notifications at the end. `PlatformScheduler`
  restarts it when Wi-Fi or a connection comes back (even after a reboot). The notification
  permission is asked on the first download (Android 13+).
- Requirements: Wi-Fi only (`NETWORK_UNMETERED`, the default) or any connection (`NETWORK`).
  Stop reasons: paused by you, signed out (downloads are kept and continue after signing in), and
  offline (the app can't reach the server, or Go offline).
- Playback: `KagePlayerView` reads through a read-only `CacheDataSource` over the same cache with
  `MediaItem.customCacheKey = fileId`, so a downloaded file plays with no network; streaming never
  writes to the cache. FFmpeg audio, tracks, subtitles and speed work the same.
- JS API (`modules/kage-player/index.ts`, `KageNative`): `configure`, `downloadStart`,
  `downloadRemove`, `downloadPause` / `downloadResume` / `downloadRetry` (ids),
  `downloadsPause` / `downloadsResume` (all), `setOfflineHold`, `downloadsKick`, `downloadsList`
  (state, bytes, total, percent per file id), `storageInfo` (Kage's bytes, the device's free and
  total), `setWifiOnly`, `networkState`; events `onDownloadsChanged`, `onNetworkChanged`.

**Metadata** (`src/lib/offline-store.ts`): when a download starts, the title's detail JSON (the
movie, or the show with seasons and episodes), each file's playback info (`api.videoPlayback`:
title, intro / credits segments, next file) and its artwork (poster, backdrop, the downloaded
episodes' stills, cast photos) are saved under the app's documents folder: `offline/index.json`
and `offline/images/`. Removing a title's last download removes all of it.

**The app** (`src/lib/downloads.tsx`, `src/lib/download-ui.ts`): the download buttons on detail
pages, seasons and episodes go from the download icon to a live percentage (gold while
downloading, grey when queued or paused, "II" when paused) to the gold saved mark; red means it
failed (tap to retry). A finished one opens "Remove download"; a busy one leads to the Downloads
tab. The Downloads tab lists what's in progress (per movie, or per show and season) and what's on
the tablet, with pause / resume / retry / cancel, play and remove (Undo for 3.5 s: nothing is
deleted until the toast closes), and the storage line.

**Offline mode** (`src/lib/connectivity.tsx`): automatic when the server doesn't answer a health
check (on start, on coming back to the app, when the network changes, every 15 s offline / 60 s
online; two failures in a row unless there's no network at all), or forced with "Go offline"
(remembered). The banner says which, with "Go online" when forced. Offline:

- Home, Movies, TV, Search and "More like this" show only downloaded titles, from the offline
  store; undownloaded episodes are dimmed, and anything that isn't on the tablet says so.
- The player uses the saved playback info and plays from the tablet.
- Resume points and watched marks queue up (`offline/pending.json`, newest per item) and are sent
  oldest first when the server answers again.
- Downloads wait ("Waiting for connection").
- "Remove watched episodes" (Settings, default off) deletes an episode's download when you finish
  it (past 90%, or the post-play screen).

## Layout

```
src/app/              routes (Expo Router): (app)/(tabs) for the tab roots, movie/[id], show/[id], play
src/screens/          the screens the routes render (Home, Movies, TV, Search, Downloads, Settings, details)
src/components/       tab bar, sheets, cards, detail-page parts, the download button, the offline banner
src/lib/              session, offline store, downloads, connectivity, pending sync, helpers
src/player/types.ts   the player contract the screens use
src/player/VideoSurface.tsx      Android: modules/kage-player (Media3 ExoPlayer)
src/player/VideoSurface.ios.tsx  iOS / iPadOS: placeholder until a player is built
modules/kage-player/  Expo native module, Kotlin (android/ only for now): the player view and downloads
```

Screens only ever import `@/player/VideoSurface`. Metro picks the `.ios.tsx` file on iOS, so adding an
iOS player means:

- writing `modules/kage-player/ios/` (or a second module);
- replacing `VideoSurface.ios.tsx` with the same props and events.

## Direct play on Android

ExoPlayer is a library inside the app, not part of Android:

- It reads the container itself (MKV, MP4, WebM, TS).
- It decodes video and audio with the phone's hardware decoders, which typically cover H.264, HEVC
  (including 10-bit), HDR10/HDR10+ and VP9. AV1 depends on the chip.
- Audio the phone can't decode (**DTS, DTS-HD, TrueHD**) goes through Media3's FFmpeg audio
  decoder, in software on the phone. The decoder is Jellyfin's prebuilt
  `org.jellyfin.media3:media3-ffmpeg-decoder`, which is why Media3 is pinned to its version in
  `modules/kage-player/android/build.gradle`.
  - Since every track is playable, the file's default audio track is picked, not the next one the
    phone happens to decode (often commentary or another language).
  - If a file's audio is something even FFmpeg can't decode, the app still shows its "no sound"
    notice.

Known gaps:

- **Styled ASS subtitles** show as plain text in ExoPlayer.
- **Dolby Vision** isn't supported on Samsung phones. Most DV files also carry HDR10, which plays.
- **DivX / Xvid** (MPEG-4 Part 2, mostly AVI; e.g. ALF): Android lists an MPEG-4 decoder, but these
  play sound with a black picture and no error. Streaming handles it three ways:
  - The server converts MPEG-4 Part 2 for the mobile app unless it's plain Simple Profile outside
    AVI (`TranscodeService.deviceCanDecode`).
  - The player converts if no frame shows within 4 s of playing, or no video track is picked
    (`onFirstFrame` / `onTracks` in `play.tsx`).
  - Quality has "Convert on server" (full size, H.264) whenever a file plays direct.

  **To do: downloads.** A download is the original file, so these still play sound only offline.
  Downloading one should force a conversion first, so the tablet gets an H.264 copy, not the
  original. It needs the server's convert-to-file, the same missing piece as 1080p / 720p downloads.
  Until then, the download confirm sheet could at least warn that the file won't play offline.

The server's `profile=native` playback mode (`GET /api/playback/:fileId?profile=native`) always
answers with the direct stream. `IVideoPlayback.mode` and `VideoSource.hls` are already there for a
later HLS fallback.

## iPhone / iPad (later)

- Apple's AVPlayer can't open MKV, DTS or PGS subtitles. Plan: mpv via MPVKit in a native module, the
  same choice as the desktop app.
- Building needs a Mac, or EAS Build from Windows.
- Installing on your own device needs an Apple Developer account. Without one, free provisioning
  expires every 7 days.
- `app.json` already has `ios.bundleIdentifier` and `supportsTablet`. Screens use safe areas and
  window sizes, not fixed phone dimensions.

## Build and install

`kage-mobile/` is **not** one of the root npm workspaces (Expo needs React 19, `web/` is on React 18).
It has its own lockfile, and gets `@media-ninja/shared` via `file:../shared`.

```
cd kage-mobile
npm install
npm run build:apk        # release APK -> dist/kage-<version>.apk  (-- --clean after native changes)
npm run install:phone    # newest APK onto the USB-connected phone (keeps its data)
```

Or use the VS Code tasks "Kage Mobile · Build" and "Kage Mobile · Install on phone".

- Signing uses the Kage Android key, shared with KageAmp: `~/.kage-android/signing.properties`. See `../kageamp/README.md`,
  "Releases".
- The Windows build notes (CMake 3.31.6 pin) are in `scripts/build-apk.js`.
- Package id: `com.kage.medianinja` (KageAmp is `com.kage.medianinja.music`), so both apps install
  side by side.
