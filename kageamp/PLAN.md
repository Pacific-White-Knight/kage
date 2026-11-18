# kageamp — Android music app, Plexamp style (plan)

A music-only Android app in the monorepo, talking to the same Media Ninja server.
No video. The target feel is Plexamp: fast library browsing, a beautiful now-playing
screen, gapless playback, smart crossfades, loudness levelling, radios/mixes, offline
downloads, and it works well in the background, on Bluetooth, on the lock screen and in the car.

## Status

**Phase 0 built (2026-11-07):**
- `shared/` workspace (API types + token client), with `web/` importing its types from it.
- Server: app login (`client: 'app'` returns the token, 365-day device-named session),
  `GET /api/music/albums` (paged, search, sort), `?w=` resized artwork (sharp, disk-cached).
- Expo SDK 58 app: connect/login, album grid (infinite scroll, search, sort), album screen,
  mini player.
- Native Media3 engine: `PlaybackService` + `AudioEngineModule`, with the queue in ExoPlayer,
  authed streaming and artwork, retry-then-skip, and playback that keeps going when the app is swiped away.

Decisions taken while building:
- `kageamp/` stays **out of the root workspaces** (option 2 below), with its own lockfile and
  `file:../shared`. `web/` stays on React 18.
- **Plain StyleSheet + `src/theme.ts`** instead of NativeWind for now. Expo documents Tailwind
  for web only; on native it is a third-party layer (NativeWind/Uniwind) that can be added
  once the core works.
- Windows builds pin SDK CMake 3.31.6 (long-path-aware ninja); see `scripts/build-apk.js`.

**Real phone (2026-11-07, Samsung SM-S948W, Android 17):** sideloaded over USB (Play Protect asks
to confirm each install). Sign-in, album grid, album playback, next/previous and the lock-screen
player (compact and expanded) all work; the player stays up across track changes. App icon is the
shared coin mark from `desktop-electron-legacy/resources/kage-mark.svg`, with a matching status-bar icon.

**Still open in phase 0:** the long-run checks from the acceptance test (Bluetooth, a server outage
mid-track, an hour with the screen off).

**Phase 1 + the KageAmp design (2026-11-07):** the app is renamed **KageAmp** and its UI follows
the KageAmp design (Kage design system; spec and HTML kept outside the repo). Every designed
screen and control is present; features whose backend comes later are visible but marked
"SOON" or show a "coming soon" toast.

- Real now: Home (greeting, Jump back in from play history, stations Library radio / Deep cuts /
  Rediscover, Your mixes cards, Recently added), Library (Albums / Artists / Tracks / Playlists),
  Search (genres from file tags, top result, tracks, albums, artists), album / artist / playlist
  pages, mini player, Now Playing (cover-tinted, art + visualizer modes, seek, shuffle, repeat,
  like), queue sheet (jump, remove, clear), action sheets (play next, add to queue, like, go to
  album/artist), likes + Liked tracks, streaming quality (original / MP3 320 / MP3 128),
  offline banner when the server is unreachable.
- Engine: physical shuffle (unshuffle restores album order), repeat, play next / add to queue,
  `kageamp://track/<id>` URIs resolved at load time (server address + quality), covers via an
  `ArtworkProvider` content URI, queue saved to disk and restored paused, `onPlaybackResumption`,
  play reports to `POST /api/music/plays` (retried when offline).
- Android Auto: Home (Continue, stations, recently played/added), Albums, Artists (with "Shuffle
  <artist>"), Playlists, search, like / shuffle / repeat buttons (also in the phone notification),
  readable "sign in" / "can't reach your server" rows, and a disk cache of browse responses. All
  native (works with the app closed). Tested on the DHU with the real phone (2026-11-07): browsing,
  covers, playback, next/previous, search and search results all work. Cold start passed twice:
  with KageAmp force-stopped, the car started only PlaybackService ("bound-service" in the
  ActivityManager log), then browsed and played without the app ever opening on the phone.
- Voice: `VoiceSearchActivity` (MEDIA_PLAY_FROM_SEARCH) and the session's play-from-search both
  resolve queries (artist → shuffle, album, track → its album from there; empty → last queue).
  Verified with a simulated intent. **Gemini doesn't hand requests to KageAmp**: it only offers
  Google's partner music services ("Choose a service": YouTube Music, SiriusXM…) and says it
  "can't play media directly" otherwise. Plexamp gets exactly the same answers, so this is a Gemini
  limitation, not ours. In the car, voice works through KageAmp's own search button.
- Server: `/api/music/{home,artists,tracks,search,genres,likes,playlists,stations,plays}`, track
  genres (read from tags, backfilled), album cover colour, likes / plays / playlists tables.
- Visible but not built yet: moods, mixes, radios (album/artist/track), sonically similar, lyrics
  (shows the designed empty state), crossfade, loudness leveling, EQ, downloads + offline mode,
  "keep playing similar music", drag-to-reorder. The visualizer animates like the design but
  isn't driven by the audio yet. "Data saver" is MP3 128 (the server has no AAC transcode yet).
**Phase 3 (offline) built (2026-11-07):**
- Library copy: `GET /api/music/sync` sends the whole catalogue (artists, albums, tracks, likes,
  playlists) as column lists with an ETag (~0.5 MB for ~1,500 tracks; 304 when unchanged). The
  engine keeps it in SQLite (`LibraryDb`), syncing at sign-in, app foreground (2 min gap), back
  online, pull-to-refresh and service start for Auto (30 min). Library tabs, search, album and
  playlist pages, likes and genres read it first; artist pages use the server online (Popular from
  plays) and the copy offline.
- Downloads (`DownloadEngine` + `DownloadService`, foreground `dataSync`): albums and playlists
  (incl. Liked tracks), one track at a time, original files in app-private storage, shared between
  downloads; pause/resume/retry/cancel, pause all/resume all, Wi-Fi only with "Download now",
  waiting for connection, progress notification. Playlists re-check their tracks after each sync.
  The player plays the file instead of streaming whenever one exists.
- Offline mode (switch in Playback settings, or the server unreachable): banner variants (Shuffle
  all / Go online), Downloaded filter forced on, non-downloaded music dimmed ("Not downloaded"),
  Home shows Downloaded albums, playing a list keeps only downloaded tracks, and the current track
  switches to downloaded music (paused) when it isn't downloaded. Forced offline refuses to stream.
- Tested on the emulator against a copy of the database: sync, download (progress %, tab ring,
  gold ✓, track badges), then with the server stopped: banner, dimming, Downloaded filter, and the
  downloaded album playing from the file. Real phone (2026-11-07): downloaded an album, offline
  mode on/off, and playback in airplane mode all work.
- Not yet: Android Auto doesn't read the library copy / show downloads (it uses its own response
  cache), download quality choice, auto-download rules, single-track downloads.

**Phase 4 (partial) built (2026-11-07):** items 1, 2, 4, 5, 6, 8 of the remaining list.
- Lyrics: `GET /api/music/tracks/:id/lyrics`, from the file's tags, else LRCLIB (free), cached in
  `track_lyrics` (a miss is retried after 14 days). Now Playing scrolls synced lines (current line
  bright, tap to seek), shows plain lyrics, or the "No lyrics yet" / "Instrumental" states.
- Radios: `GET /api/music/radio?type=track|album|artist|playlist|mix|mood&id=`, built from the
  artist, similar artists (Deezer "related", free, no key, looked up monthly in the background and
  kept only when in the library: `artist_similar`) and genre; same artist never twice in a row.
  Moods map to genre keywords. Wired to the radio buttons, ⋮ menus, mood chips, Your mixes ("With
  A and B"), "Similar artists" on artist pages and "Sonically similar" (albums by similar artists).
- Loudness leveling: server task (ReplayGain tags, else ffmpeg `ebur128`) stores LUFS + true peak
  per track; the engine turns each track down towards −16 LUFS with 1 dB of headroom (player
  volume, so it never boosts quiet tracks).
- Equalizer: an ExoPlayer audio processor with the design's six bands (shelves at 60 Hz / 15 kHz,
  peaks between) and presets; same on every phone. Visualizer: a second processor computes a
  30-band FFT only while the visualizer is open (no microphone permission).
- Data saver = AAC 128 (`/api/audio/:id?format=aac`, cached .m4a).
- Tuned on the phone: lyrics estimate the position between the engine's 1 s progress ticks and
  light each line 0.5 s early (`LEAD_S`); the text fades at the edges with a mask (no overlay).
  Visualizer frames are queued and released at a steady 30/s (the backlog matches the audio lead,
  so no latency guess), with fast-rise / slow-fall bars and linear 40 ms glides on the UI thread.
- Playlists (2026-11-07, design's sheets): "New playlist" row in Library › Playlists, "Add to
  playlist…" on track and album ⋮ menus (tick / untick each playlist, New playlist from there),
  "Remove from this playlist" on a playlist's track rows, "Delete playlist" (with Undo). Uses the
  server's `POST/PUT/DELETE /api/music/playlists…` (built with the web version); each answer is
  written into the library copy at once (`libPlaylistPut` / `libPlaylistDelete`), and a
  downloaded playlist fetches tracks it gained. Edits need the server (offline says so). No rename
  in the design yet.
- Keep playing similar music (queue sheet toggle, default on): when the last queued track starts
  (repeat off), the engine appends 25 tracks from that track's radio, so it carries on gaplessly,
  also in the car; "Playing similar music" shows when it gets there. Skipped in offline mode.
- Artist photos: Deezer's picture for each matched artist (600 px, `images/music-artists/<id>/`),
  as `imageUrl` on artists (API + sync) and in Android Auto. Matching now prefers an exact name,
  then the most fans (v1 matched Eminem to "Emine'm"); `matchVersion` re-checks every artist when
  the rules change.
- Deferred (2026-11-07): crossfade, sonic similarity (and Sonic journey); they stay SOON.
- Release setup (phase 6, 2026-11-07): version 1.0.0 (versionCode 3). Own signing key in
  `~/.kageamp/` (outside the repo), wired by `plugins/with-release-signing.js`; `npm run release`
  bumps the version and builds a signed APK + Play bundle. Play internal testing is documented in
  the README (needs a developer account); not set up.
- Decided not to do (2026-11-07): Android Auto Downloads/Radios tabs and offline browsing from the
  library copy; drag-to-reorder in the queue (the drag handles stay decorative, tap shows "coming
  soon").
- Deferred (not now, maybe later): download extras (single songs, download quality, auto-download
  Liked / recently played, storage limit).

- Not in the design but needed: an Account section (server, user, sign out) at the bottom of the
  Playback sheet.

## How Plexamp is built (and what we copy)

Plexamp's app layer is **React Native + Expo**. Its audio engine is **native**: a custom
player library (TREBLE) on top of a low-level audio engine. The UI is JS; everything that
has to be sample-accurate or keep running in the background is native.

We do the same:

| Layer | Choice | Why |
|---|---|---|
| App / UI | **React Native + Expo** (dev build, not Expo Go), TypeScript | Same language and React patterns as `web/`; Expo handles builds, updates and native modules cleanly. |
| Styling | **NativeWind** (Tailwind for RN) | Reuse the web app's colour/spacing tokens and class habits. |
| Navigation | Expo Router | File-based, like the web pages. |
| Data | TanStack Query + a small SQLite cache (`expo-sqlite`) | Instant library browsing, works offline. |
| Audio engine | **Custom Expo native module in Kotlin on AndroidX Media3** (ExoPlayer + `MediaLibraryService`) | Background playback, notification, lock screen, Bluetooth, Android Auto and audio focus come with Media3. A custom module (instead of `react-native-track-player`) leaves room for crossfade, loudness levelling and a visualizer, which need control of the PCM pipeline. |
| Secure storage | `expo-secure-store` | Session token. |

## Monorepo layout

```
kageamp/                       # Expo app (npm workspace)
  app/                        # Expo Router screens
    (auth)/connect.tsx        # server URL(s) + login
    (tabs)/home.tsx           # recently played/added, mixes
    (tabs)/library.tsx        # artists / albums / tracks / genres / playlists
    (tabs)/search.tsx
    (tabs)/downloads.tsx
    artist/[id].tsx, album/[id].tsx, playlist/[id].tsx
    now-playing.tsx           # full-screen player (modal)
  src/components/, src/hooks/, src/theme/
  modules/audio-engine/       # Expo module (Kotlin): Media3 service + JS API
    android/src/main/java/…/AudioEngineModule.kt
    android/src/main/java/…/PlaybackService.kt     # MediaLibraryService
    android/src/main/java/…/processors/            # loudness, crossfade, FFT tap
    src/index.ts                                   # typed JS API + events
  app.json / eas.json
shared/                       # new workspace: API types + typed client, used by web and mobile
  src/types.ts                # moved from web/src/types.ts (web re-exports it)
  src/api.ts                  # fetch wrapper: base URL + Bearer token
```

**Monorepo risk:** `web/` is on React 18; current Expo uses React 19. With npm workspaces,
two React versions get hoisted badly. Options, in order of preference:
1. Upgrade `web/` to React 19 first (small app, mostly mechanical), then share one React.
2. Keep `kageamp/` out of the root workspaces (own `package-lock.json`) and consume
   `shared/` as a `file:` dependency.

## Server work

The music side of the server is thin today (albums list without paging, album detail,
`/api/audio/:trackId` with MP3 transcodes). The app needs:

1. **Token auth for apps**: `POST /api/auth/login` with `{ client: 'mobile', deviceName }`
   returns the session token in the body (cookies stay for the web). The server already
   accepts `Authorization: Bearer`. Add a "Devices" list in Settings to revoke tokens.
2. **Paged music APIs** (same pattern as `/api/movies/browse`):
   `GET /api/music/artists`, `/albums` (sort: added, played, year, title; filters: genre,
   decade), `/artists/:id` (albums, top tracks, appears-on), `/albums/:id`,
   `/tracks?ids=…`, `/genres`, `/recent` (played/added).
3. **Playlists**: entity + CRUD, plus smart "liked tracks". **Ratings/likes** per track/album.
4. **Play history / scrobbles**: `POST /api/music/plays` (track, startedAt, playedSeconds,
   completed), batched and sent later when offline. Feeds "recently played", top tracks and radios.
5. **Audio formats**: keep direct play for what Android decodes (FLAC, MP3, AAC, Opus,
   Vorbis, WAV). Add **Opus and AAC transcodes** (better than MP3 per bit) at
   96/128/192/256 kbps, cached like the MP3 cache. Return codec, bitrate, sample rate and
   bit depth per track so the app can choose original vs transcode.
6. **Loudness analysis** (scheduled task, like intro detection): EBU R128 integrated
   loudness + true peak per track, plus album gain, via ffmpeg `ebur128`. Read ReplayGain
   tags if present. Store on the track. This drives loudness levelling and smart fades.
7. **Image sizes**: `GET /api/images/...?w=300` resized and cached (e.g. with `sharp`).
   Phones shouldn't download full-size covers.
8. **Sync manifest** for downloads: `GET /api/music/sync?since=…` (changed/removed ids).
9. **Lyrics** (later): fetch synced lyrics from LRCLIB (free, no key), cache per track.
10. **Radios / mixes** (later): server-side queue generators. Start rule-based (same
    artist, related artists from MusicBrainz, genre, era, play history), then sonic
    similarity (see phase 5).

Remote access: on Wi-Fi the phone reaches `http://<pc-ip>:3840` (the server already listens
on `0.0.0.0`). Away from home, use **Tailscale** rather than port-forwarding. The app keeps a
list of server URLs (LAN, Tailscale) and picks the first that answers `/api/health`, like Plex.

## Audio engine (Kotlin, Media3)

- `PlaybackService : MediaLibraryService`: owns ExoPlayer, the media session, the notification
  and the browse tree for Android Auto.
- Queue = ExoPlayer playlist. **Gapless** comes from ExoPlayer for FLAC/Opus and for MP3/AAC with
  encoder delay/padding metadata.
- **Loudness levelling**: an `AudioProcessor` applying per-track (or album, when playing an album
  in order) gain from the server's R128 data, with a true-peak limiter.
- **Smart crossfade ("sweet fades")**: two ExoPlayer instances overlapping, with fade length chosen
  from loudness data. Never on gapless album playback.
- **Visualizer**: an `AudioProcessor` PCM tap → FFT → throttled events to JS (no microphone
  permission, unlike Android's `Visualizer`).
- Streaming: `DataSource` with the Bearer header; `CacheDataSource` for recent tracks; downloads
  via Media3 `DownloadManager` (survives app restarts, Wi-Fi-only option).
- JS API: `load(queue, startIndex, position)`, `play/pause/seek/skip`, `setQueue/insertNext/append`,
  `setRepeat/shuffle`, `setCrossfade`, `setLevelling`, events (`state`, `position`, `track`,
  `queue`, `fft`, `error`). Position events throttled; the UI interpolates.
- Reports plays to JS, and JS batches them to the server.

### Background playback and lock-screen continuity (hard requirement)

The web player bug (in emulation-ninja `providers/audioPlayerProvider.tsx`): Android Chrome
removes the media notification/lock-screen player the moment nothing on the page is playing,
and swapping `<audio>.src` between tracks creates that moment. That app fixed it with a looping
silent `<audio>` covering the gap, ignoring `pause` events during the swap, and reloading the
source after a load failed while the screen was off.

The native engine avoids the gap by design, and these rules keep it that way:

1. **The queue lives in the native player, not in JS.** The whole queue is ExoPlayer's playlist.
   When a track ends, ExoPlayer advances by itself (already buffered, gapless). JS is never asked
   to "load the next track". With the screen off, JS may be throttled or suspended; native playback
   doesn't care.
2. **One long-lived player and session.** The `MediaSession` and its player are created once in
   `PlaybackService` and never released, stopped or emptied between tracks. Replacing the queue
   (play another album) is one atomic `setMediaItems(items, startIndex, position)`. No
   `stop()`/`clearMediaItems()` first, so the session never reports idle, and the notification
   updates in place instead of disappearing and reappearing.
3. **Crossfade uses the same trick as the silent track, natively.** Two ExoPlayers overlap during a
   fade, but the session is bound to a single facade player (`ForwardingPlayer` over whichever
   instance is "current"). The lock screen only ever sees one continuously playing player, whose
   metadata changes at the handover. The second player is internal.
4. **Foreground service done right**: `foregroundServiceType="mediaPlayback"` (Android 14+),
   `POST_NOTIFICATIONS` (13+). Media3's `MediaSessionService` promotes/demotes the service itself.
   While paused, the notification stays (dismissible), and play from the lock screen resumes.
5. **Screen-off networking**: `setWakeMode(C.WAKE_MODE_NETWORK)` (wake + Wi-Fi lock), a
   `LoadErrorHandlingPolicy` that retries with backoff, and skip-on-unrecoverable-error inside the
   service. This is the native version of the "load failed while the screen was off" recovery.
   Nothing waits for the app to come to the foreground.
6. **Never report pause during a transition**: track changes are `onMediaItemTransition` with
   `isPlaying` staying true. JS UI listens to events; it never drives the session's playback state.
7. **OEM battery killers** (Samsung, Xiaomi): an optional prompt to set the app's battery usage to
   "Unrestricted", shown only if the service was killed during playback.

**Acceptance test (phase 0 and every release):** screen off, play a 10-track album from the server
over Wi-Fi. The lock-screen player must never disappear, flash "paused" or lose artwork between
tracks. Also test: skip from the lock screen, Bluetooth next/previous, pause for 10 min then resume
from the lock screen, a server outage mid-track (retry, then skip), and the app swiped away from
recents (playback continues).

## Android Auto (essential, built from phase 1)

Android Auto shows media apps with a car-safe UI drawn by the car/phone, not by us. The app
supplies a **browse tree, search and a session**. Media3's `MediaLibraryService` is exactly that
interface, so the same `PlaybackService` serves the phone, the lock screen and the car.

**The big architectural rule: Auto must work without React.** The car can start the service cold
(phone in a pocket, app never opened), and the JS runtime may not be running. So the browse tree,
search, artwork and playback are all native:

- **Native API client** (OkHttp) using the token. On login, JS hands the token and server URLs to
  the module, which stores them in its own encrypted prefs (Keystore-backed).
- **Native library cache**: one SQLite database, owned by the native module and also read by the
  React UI through the module (or the same `expo-sqlite` file). Auto browsing is instant and works
  with no signal (downloaded items only).
- **Artwork**: the car fetches artwork itself and can't send our auth header. Serve covers through
  a `ContentProvider` (`content://…/artwork/<albumId>`) that reads the local cache or fetches with
  the token.

**Browse tree** (top tabs max 4, per Auto guidelines):

```
Home        → Continue (last queue), Recently played, Recently added, Mixes/radios
Library     → Artists → albums → tracks · Albums · Playlists · Genres · Liked
Downloads   → everything playable offline
Radios      → Library radio, artist radios for top artists, decade radios
```

- Content style hints: grid for albums/artists/playlists, list for tracks. Playable + browsable
  flags on albums/playlists ("play all" from the folder).
- Paging (`onGetChildren` with page/pageSize). Auto limits list lengths while driving, so
  surface "recent/top" lists first.
- **Search**: `onSearch` / `onGetSearchResult`, using the server's quick search (music group),
  falling back to the local cache offline.
- **Voice**: "Hey Google, play <artist/album/song> on Media Ninja" arrives as a play-from-search
  request (`onAddMediaItems` / `onSetMediaItems` with a search query). Resolve with the same search,
  play the best match (artist → artist radio/shuffle, album → album, track → track + radio after),
  and an empty query means "resume last queue or library radio".
- Custom session commands as Auto buttons: like/unlike, shuffle, repeat, start radio from the
  current track.
- Error states the car can show: "Sign in on your phone", "Server unreachable, showing downloads".

**Installing for Auto.** Android Auto hides sideloaded apps by default. Either:
- turn on Android Auto developer settings → "Unknown sources" on the phone (fine for personal use), or
- ship through a Play Console **internal testing** track (installs count as Play installs; no public
  listing).

**Testing**: the Desktop Head Unit (DHU) from the Android SDK on the PC for daily development, plus
a real car before each release. Add an Auto checklist to the acceptance test: cold start from the
car with the app closed, browse each tab, voice play an artist/album/song, lose signal mid-drive
(downloads still browsable/playable), phone call interruption and resume.

Out of scope for now: **Android Automotive OS** (Google built into the car, no phone). It's a
separate build target that reuses the same service, so it can be added later.

## Phases

### Phase 0 — skeleton that plays music (~3–4 days)
- Prerequisite: scan a music library into the server (current DB has 0 albums/tracks).
- `shared/` package (types + client); web switched to it.
- Server: token login for apps, paged albums, image resize.
- Expo app: connect/login, album grid, album screen, tap a track → native module plays it with
  notification + lock-screen controls, background playback. Test on a real phone over Wi-Fi.
- Pass the lock-screen acceptance test above before moving on.

### Phase 1 — a real player
- Queue (play next, add to queue, reorder), shuffle/repeat, gapless, resume after app kill,
  Bluetooth/headset buttons, audio focus (calls, other apps).
- Mini player + full now-playing (artwork, scrubber, queue sheet, artwork colour theming).
- Play history sent to the server.
- **Android Auto, first version**: native API client + token handover, artwork `ContentProvider`,
  browse tree with Home (Continue, Recently played/added) and Library → Albums. Works on DHU from a
  cold start with the app closed.

### Phase 2 — library
- Artists, albums, tracks, genres, playlists, likes; search (reuse `/api/search/quick` music group);
  home (recently played/added, top this month).
- Native SQLite cache shared by the UI and Auto: library browsing is instant and works offline.
- **Android Auto, complete**: full browse tree, search, voice "play X on Media Ninja", like/shuffle/
  repeat/radio buttons, error states. Test in a real car.

### Phase 3 — offline
- Download album/playlist/artist, auto-download liked tracks, "keep recently played".
- Quality settings per network: original on Wi-Fi, Opus 128/192 on mobile data; download quality.
- Storage view and cleanup. Offline mode: only downloaded items are playable, plays sync later.

### Phase 4 — the Plexamp feel
- Loudness levelling (server task + engine processor).
- Smart crossfade.
- Visualizer on the now-playing screen.
- Synced lyrics.
- Rule-based radios: artist radio, library radio, decade/"time travel" radio, "more like this album".

### Phase 5 — smarts
- Auto: add Downloads and Radios tabs (needs phases 3–4).
- Sonic similarity: server task computing audio embeddings per track (an ML audio model run
  offline on the PC), giving "sounds like" radios and better mixes.

### Phase 6 — release
- Local release builds (`eas build --local` or Gradle), signed APK sideloaded; optionally a Play
  Console internal-testing track. OTA JS updates via EAS Update (optional).

## Tooling needed

- Android Studio (SDK, platform tools, emulator), JDK 17.
- Node 20+ (already), Expo CLI via `npx expo`.
- A real Android phone with USB debugging for audio testing (emulators are poor for audio,
  Bluetooth and Auto).
- Android Auto Desktop Head Unit (DHU), from the SDK Manager → SDK Tools, for car testing on the PC.

## Risks / things to know

- **React 18 vs 19 in one workspace**: see the monorepo note. Decide before phase 0.
- **Crossfade vs gapless** is the trickiest engine work. Ship gapless first; crossfade later.
- **Music metadata is basic** (artist/album/track, MusicBrainz ids). Genres, album artists vs
  track artists, compilations and artist images will need scanner work for a Plexamp-quality library.
- **Auto needs native-first code**: anything Auto shows (browse, search, artwork, auth) can't
  live only in React. Keep data access in the native module, with React as a client of it.
- **Sideloaded apps are hidden in Android Auto** unless "Unknown sources" is enabled in Auto's
  developer settings, or the app comes from a Play internal-testing track.
- **Remote access** depends on networking (Tailscale recommended). No public exposure planned.
- **Formats Android doesn't decode** (e.g. ALAC on some devices, DSD) go through server transcodes.

## Reference

- Plexamp v3 write-up (React Native + Expo, TREBLE engine).
- AndroidX Media3: `ExoPlayer`, `MediaLibraryService`, `DownloadManager`, `AudioProcessor`.
- Expo Modules API (Kotlin), NativeWind, Expo Router.
- LRCLIB (lyrics), EBU R128 / ffmpeg `ebur128`.
