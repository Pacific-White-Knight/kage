# kage-mobile

Media Ninja's phone and tablet app for **movies and shows**. Music is the separate KageAmp app
(`../kageamp`).

Android first; iPhone and iPad come later. The app is laid out so iOS can be added without changing
the screens.

## What it does now (scaffold)

- Signs in to your server with a token (same login as KageAmp; each app has its own session).
- Home: Continue watching, Recently added movies and shows.
- Movie page (Play / Resume) and show page (next up, seasons, episodes).
- Full-screen landscape player with **direct play**:
  - The phone streams the original file from `/api/stream/<fileId>` (HTTP range requests) and
    decodes it itself; the server converts nothing.
  - The resume point is saved every 10 s and when you leave the player.

## Layout

```
src/app/              screens (Expo Router)
src/player/types.ts   the player contract the screens use
src/player/VideoSurface.tsx      Android: modules/kage-player (Media3 ExoPlayer)
src/player/VideoSurface.ios.tsx  iOS / iPadOS: placeholder until a player is built
modules/kage-player/  Expo native module, Kotlin (android/ only for now)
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

Known gaps:

- **DTS and TrueHD audio.** Most phones can't decode these. The player reports tracks the phone
  can't decode, and the app says so ("no sound").
  - Fix, either option:
    - add Media3's FFmpeg audio decoder (the renderer factory already prefers extensions);
    - let the server convert only the audio track (`/api/playback` with an audio-only remux).
- **Styled ASS subtitles** show as plain text in ExoPlayer.
- **Dolby Vision** isn't supported on Samsung phones. Most DV files also carry HDR10, which plays.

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

- Signing uses the same key as KageAmp: `~/.kageamp/signing.properties`. See `../kageamp/README.md`,
  "Releases".
- The Windows build notes (CMake 3.31.6 pin) are in `scripts/build-apk.js`.
- Package id: `com.kage.medianinja` (KageAmp is `com.kage.medianinja.music`), so both apps install
  side by side.
