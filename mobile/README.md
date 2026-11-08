# KageAmp — Android music app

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

The APK lands in `mobile/dist/kageamp-<version>.apk`. Copy it to the phone and open it
(allow installing from that source when Android asks), or `adb install -r` it over USB.

## Releases

```sh
npm run release              # 1.0.0 → 1.0.1 (or: -- minor, -- major, -- 1.4.0, -- --same)
```

This bumps `version` and `android.versionCode` in `app.json` (the code must grow with every
build you install over an older one, and every Play upload), regenerates `android/`, and builds
`dist/kageamp-<version>.apk` (sideload) and `dist/kageamp-<version>.aab` (Play). It prints which
certificate signed the APK. Commit the `app.json` bump.

**Signing key.** Releases are signed with KageAmp's own key, kept outside the repo:

- `~/.kageamp/kageamp-release.jks`: the key (PKCS12, alias `kageamp`, valid until 2054).
- `~/.kageamp/signing.properties`: `storeFile`, `storePassword`, `keyAlias`, `keyPassword`.
  `KAGEAMP_SIGNING=<path>` points elsewhere (another PC, CI).

**Back up that folder** (password manager or another disk). Android only installs an update
signed with the same key, so without it you'd have to uninstall, losing downloads and sign-in.
`plugins/with-release-signing.js` wires it into Gradle on every prebuild; without the file,
`build:apk` still works but signs with the debug key and warns, and `release` refuses to run.

Switching an installed debug-signed build to a release-signed one needs one uninstall first
(Android rejects a different key): sign in again and re-download afterwards.

**Google Play internal testing (optional).** It lets Android Auto show KageAmp without its
"Unknown sources" developer setting, and installs and updates through the Play Store:

1. Create a Google Play developer account (one-time USD 25) and an app with the package
   `com.kage.medianinja.music`.
2. Turn on Play App Signing and upload `dist/kageamp-<version>.aab` to **Testing → Internal
   testing**; our key becomes the upload key (Play re-signs installs with its own app key).
3. Fill in what Play asks before the first internal release: privacy policy URL, Data safety
   (account details and listening history go only to your own server), content rating, and the
   foreground-service declarations (`mediaPlayback` for playback, `dataSync` for downloads).
4. Add your Google account as a tester and open the opt-in link on the phone. Uninstall the
   sideloaded build first: Play-signed installs use Play's key.

Later releases: `npm run release`, upload the new `.aab` to the same track.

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

- `src/app/`: screens (Expo Router). `connect`, and under `(app)/` one stack: the tab roots
  `index` (Home), `library`, `search`, `downloads`, plus `album/[id]`, `artist/[id]`,
  `playlist/[id]`. `(app)/_layout.tsx` adds the mini player, tab bar, Now Playing, sheets and toasts
  as overlays.
- `src/components/`: design pieces (`ui.tsx`, `rows.tsx`, `chrome.tsx`, `sheets.tsx`,
  `NowPlaying.tsx`, `DetailPage.tsx`, `Icon.tsx`).
- `src/lib/`: `session` (server + token, handed to the engine), `player` (React mirror of the
  native player), `ui` (sheets, toasts, Now Playing), `library` (likes, query keys), `nav`,
  `connection` (server reachability), `tone` (the design's gradient placeholders).
- `modules/audio-engine/`: `PlaybackService` (Media3 `MediaLibraryService`: queue, shuffle/repeat,
  saved queue, notification, lock screen, Bluetooth, Android Auto via `AutoLibrary`),
  `ArtworkProvider` (covers for System UI and Auto), `PlayReporter` (listens to the server),
  `AudioEngineModule` (JS bridge).

## Android Auto

Sideloaded apps are hidden in Android Auto until you enable its developer settings (tap the
version number 10 times) and turn on **Unknown sources**; installs from Play (see Releases) don't
need it. For development, the Desktop Head Unit
(`sdkmanager "extras;google;auto"`) shows the car UI on the PC.
