# Media Ninja — Android music app

Plexamp-style music player for the Media Ninja server. React Native + Expo for the UI, with a
native Kotlin audio engine on AndroidX Media3 (`modules/audio-engine`). See [PLAN.md](PLAN.md)
for the roadmap.

`mobile/` is **not** one of the root npm workspaces: Expo needs React 19 while `web/` is on React 18.
It has its own `package-lock.json` and uses `../shared` (API types + client) via `file:../shared`.

## Build an APK (sideload)

One-time setup on Windows:

- JDK 17 and the Android SDK (`%LOCALAPPDATA%\Android\Sdk`).
- `sdkmanager "cmake;3.31.6"`: the SDK's default CMake ships a ninja that can't handle Windows
  paths over 260 characters, which `react-native-worklets` hits.

```sh
cd mobile
npm install
npm run build:apk          # add -- --clean after changing app.json or native modules
```

The APK lands in `mobile/dist/media-ninja-music-<version>.apk`. Copy it to the phone and open it
(allow installing from that source when Android asks).

## Connect

Use the PC's LAN address and port, e.g. `192.168.1.100:18470`. Windows Firewall must allow inbound
connections to the server on that port (private networks). Away from home, use the PC's Tailscale
address instead.

## Develop

```sh
npm run android     # builds a debug app, installs it on a connected phone/emulator, starts Metro
npm run typecheck
npm run lint
```

From the emulator, the PC's server is `10.0.2.2:18470`.

## Layout

- `src/app/`: screens (Expo Router). `connect`, `(app)/index` (albums), `(app)/album/[id]`, `(app)/settings`.
- `src/lib/session.tsx`: server + token (SecureStore), handed to the native engine.
- `src/lib/player.tsx`: React mirror of the native player (events in, commands out).
- `modules/audio-engine/`: `PlaybackService` (Media3 `MediaLibraryService`: queue, notification,
  lock screen, Bluetooth, and Android Auto from phase 1) and `AudioEngineModule` (JS bridge).
