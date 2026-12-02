# KageAmp — Android music app

Plexamp-style music player for the Kage server. React Native + Expo for the UI, with a
native Kotlin audio engine on AndroidX Media3 (`modules/audio-engine`). See [PLAN.md](PLAN.md)
for the roadmap.

`kageamp/` is **not** one of the root npm workspaces: Expo needs React 19 while `web/` is on React 18.
It has its own `package-lock.json` and uses `../shared` (API types + client) via `file:../shared`.

## Build an APK (sideload)

One-time setup on Windows:

- JDK 17 and the Android SDK (`%LOCALAPPDATA%\Android\Sdk`).
- `sdkmanager "cmake;3.31.6"`: the SDK's default CMake ships a ninja that can't handle Windows
  paths over 260 characters, which `react-native-worklets` hits.

```sh
cd kageamp
npm install
npm run build:apk          # add -- --clean after changing app.json or native modules
```

The APK lands in `kageamp/dist/kageamp-<version>.apk`. Copy it to the phone and open it
(allow installing from that source when Android asks), or `adb install -r` it over USB.

## Releases

```sh
npm run release              # 1.0.0 → 1.0.1 (or: -- minor, -- major, -- 1.4.0, -- --same)
```

This bumps `version` and `android.versionCode` in `app.json` (the code must grow with every
build you install over an older one, and every Play upload), regenerates `android/`, and builds
`dist/kageamp-<version>.apk` (sideload) and `dist/kageamp-<version>.aab` (Play). It prints which
certificate signed the APK. Commit the `app.json` bump.

**Signing key.** Releases are signed with the Kage Android key, one key for every Kage Android
app (KageAmp and kage-mobile), kept outside the repo:

- `~/.kage-android/kage-android-release.jks`: the key (PKCS12, alias `kage-android`, valid until
  2054). Its certificate says `CN=KageAmp, O=Kage` (it was made for KageAmp first); that can't
  change without a new key, which installed apps wouldn't accept as an update.
- `~/.kage-android/signing.properties`: `storeFile`, `storePassword`, `keyAlias`, `keyPassword`.
  `KAGE_ANDROID_SIGNING=<path>` points elsewhere (another PC).
- GitHub's release builds get it from the organization secrets `KAGE_ANDROID_KEYSTORE_BASE64`,
  `KAGE_ANDROID_STORE_PASSWORD`, `KAGE_ANDROID_KEY_ALIAS` and `KAGE_ANDROID_KEY_PASSWORD`.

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

**VS Code tasks** (Terminal → Run Task):

- **KageAmp Test 1 · Build**: an APK with your latest code, same version number (nothing to commit).
- **KageAmp Test 2 · Install on phone**: puts the newest APK in `dist/` on the phone over USB,
  keeping its data (`npm run install:phone`). Use it after Test 1, or after a release.
- **KageAmp Release · New version**: asks patch / minor / major / --same, bumps the version and
  builds the signed APK + Play bundle. Commit the `app.json` bump afterwards.
- **KageAmp Release · New version + install on phone**: the release, then the install.
