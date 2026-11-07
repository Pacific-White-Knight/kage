# desktop-qt — Qt + libmpv desktop app, Plex HTPC style (plan)

A second desktop shell next to `desktop/` (Electron), modelled on **Plex HTPC**:

- The **existing React UI**, loaded from the server like Electron does.
- **libmpv in-process** as the only video engine. Everything direct-plays: HEVC, AV1,
  DTS/TrueHD, PGS/ASS subtitles, any container. No transcoding.
- **Real HDR**: mpv's `gpu-next` renderer outputs through its own Direct3D 11 HDR swapchain
  (not tone-mapped to SDR).
- **HDR switching**: the app turns Windows "Use HDR" on for the display the player is on
  when an HDR file starts, and restores it when playback stops.
- **HDR metadata passthrough** (optional): the file's static HDR10 metadata (MaxCLL/MaxFALL)
  goes to the display so the TV tone-maps, instead of mpv.
- Plus what Plex HTPC also does: audio passthrough to an AVR, refresh-rate switching,
  media keys, fullscreen-first 10-foot use that still works windowed.

Format limits are the same as Plex on Windows: HDR10 yes, **no true Dolby Vision or HDR10+
output**. Dolby Vision files play via mpv/libplacebo as HDR10 (PQ).

## Why not the OpenGL embedding (Jellyfin Media Player's approach)

libmpv's render API only supports OpenGL, and drawing video into a Qt OpenGL scene means an
8-bit SDR window. mpv then has to tone-map, which is why JMP users report HDR looking dark
or flat. To output HDR, mpv has to **own its Direct3D 11 swapchain**, which means mpv renders
into its own native window (`--wid`), not into Qt's scene.

## Window architecture

The web UI can't be drawn inside mpv's swapchain, so the app is **two stacked windows**,
kept in sync by one process:

```
┌──────────────────────────────────────────────┐
│ UI window (top, owned by the video window)   │  QtWebEngine, per-pixel transparent,
│  - whole React app, receives all input       │  frameless; opaque everywhere except
│  - transparent where video should show       │  the player page
├──────────────────────────────────────────────┤
│ Video window (bottom, owner, in the taskbar) │  native HWND, mpv renders here with
│  - black when idle                           │  vo=gpu-next, gpu-api=d3d11 (HDR)
└──────────────────────────────────────────────┘
```

- An owned window always stays above its owner, so z-order is free. Minimise and restore
  carry the owned window with them.
- Move/resize: driven from the UI window; both windows are repositioned together with
  `DeferWindowPos` so they don't tear apart while dragging.
- Fullscreen: both go fullscreen on the same monitor. This is the main Plex-style use and the
  easy case (nothing moves).
- Not playing: the web page paints its normal opaque background; the video window is
  invisible underneath.

This is the same idea the Electron attempt tried, but the reasons it failed don't apply:
there, mpv was a separate process, positioned across processes with win32 calls via koffi.
Here both windows belong to one Qt process, share one event loop, and mpv is a library.

## Decisions

| Question | Choice | Why |
|---|---|---|
| Language | **C++17** | libmpv is a C API, and the Win32 work (window ownership, DisplayConfig HDR switching, refresh rate) is plain C++. Small native core (~2–3k lines). |
| Qt | **Qt 6.8 LTS** (or newer 6.x), MSVC 2022 x64 | QtWebEngine on Windows needs MSVC. Modules: Quick, WebEngineQuick, WebChannel. Qt stays on its default D3D11 backend. |
| Install Qt | Qt online installer / `aqtinstall` | Building QtWebEngine from source takes hours. |
| libmpv | Prebuilt `mpv-dev-x86_64` (shinchiro), with libplacebo / gpu-next / d3d11 | `scripts/fetch-libmpv.ps1` → `third_party/mpv/` (gitignored). |
| Build | CMake + `CMakePresets.json` | Root npm scripts: `dev:qt`, `build:qt`, `pack:qt`. |
| UI | Existing `web/` app | Prod `http://127.0.0.1:3840`, dev Vite `http://127.0.0.1:5174`. |
| Electron | Stays as-is | The web app must keep working in browser, Electron and Qt. |

## Folder layout

```
desktop-qt/
  CMakeLists.txt
  CMakePresets.json
  README.md
  scripts/
    fetch-libmpv.ps1
    pack.ps1                   # windeployqt + libmpv dll + zip/installer
  third_party/mpv/             # gitignored: include/, libmpv-2.dll, mpv.lib
  resources/
    icon.ico, icon.png
    qml/UiWindow.qml           # transparent WebEngineView
    js/bridge-shim.js          # builds window.mediaNinja from QWebChannel
  src/
    main.cpp                   # app setup, single instance, dev/prod URL
    VideoWindow.h/.cpp         # native HWND that mpv renders into
    UiWindow.h/.cpp            # owned transparent window hosting the web UI
    WindowPair.h/.cpp          # keeps both windows in sync (move/resize/min/fullscreen)
    MpvPlayer.h/.cpp           # mpv handle, options, properties/events -> Qt signals
    HdrSwitch.h/.cpp           # DisplayConfig: query/enable/restore HDR per monitor
    RefreshRate.h/.cpp         # match display refresh rate to content (optional)
    Bridge.h/.cpp              # QObject over QWebChannel: window, player, dialogs
    ServerLauncher.h/.cpp      # health check + start backend if not running
    MediaKeys.h/.cpp           # SMTC / media keys, prevent sleep while playing
    Tray.h/.cpp
```

## mpv configuration (starting point)

```
vo=gpu-next
gpu-api=d3d11
hwdec=d3d11va               # zero-copy decode on the same D3D11 device
target-colorspace-hint=yes  # only when "HDR metadata passthrough" is on
video-sync=display-resample # smooth motion; refresh-rate switching handles the rest
ao=wasapi
audio-spdif=                # set from settings, e.g. ac3,eac3,dts,dts-hd,truehd
input-default-bindings=no   # React owns the keyboard
osc=no
keep-open=yes
cache=yes
```

Settings exposed in the web Settings page (only in Qt): HDR switching, HDR metadata
passthrough, refresh-rate switching, audio passthrough codecs, exclusive audio.

## HDR switching

- Find the monitor the video window is on (`MonitorFromWindow`), and map it to its
  DisplayConfig target.
- Read its state (`DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO`, plus `..._INFO_2` on Windows 11
  24H2, which reports HDR separately from "advanced color"/ACM).
- If the file is HDR (from mpv `video-params/gamma` = `pq`/`hlg`, or the server's
  `hdrKind`) and the display supports HDR but it's off, turn it on
  (`DISPLAYCONFIG_SET_ADVANCED_COLOR_STATE`, or `DISPLAYCONFIG_SET_HDR_STATE` on 24H2).
  Restore the previous state on stop, on app exit, and from a crash guard.
- Known Plex issue to test for: on 24H2, Auto Color Management can make the display look
  "already HDR". Use the 24H2 HDR-specific query, not just advanced color.

## The bridge (`window.mediaNinja`)

Keep the shape Electron exposes, and add `player` and `display`:

```ts
window.mediaNinja = {
  isDesktop: true,
  shell: 'qt',                          // Electron sets 'electron'
  pickFolder(): Promise<string | null>,
  window: { minimize, maximize, close, startMove, setFullscreen(on), isFullscreen },
  player?: {
    load(opts: { path?: string; url?: string; startSeconds: number; hdr?: boolean }),
    play(), pause(), seek(seconds), stop(),
    setVolume(0..100), setMuted(bool),
    setAudioTrack(id), setSubtitleTrack(id | null),
    on(event, cb),  // 'time' | 'duration' | 'paused' | 'buffering' | 'ended' | 'tracks' | 'video' | 'error'
  },
  display?: {
    info(): Promise<{ hdrCapable: boolean; hdrOn: boolean; refreshHz: number }>,
    settings: { get(), set(partial) },   // HDR switching, passthrough, audio passthrough…
  },
};
```

- `qwebchannel.js` + `bridge-shim.js` are injected with `QWebEngineScript` at
  `DocumentCreation`, so `window.mediaNinja` exists before React boots.
- `time` events are throttled to about 4 per second.

## Server changes (small)

1. `GET /api/playback/:fileId?profile=native` → always `mode: 'direct'`, never starts HLS.
   Same extras (segments, next episode, title), plus the local `path` and `hdrKind`.
2. mpv opens the **local path directly** when it exists on this machine (best seeking on
   the USB disks). Fallback: `/api/stream/:id`, with the `mn_session` cookie passed through
   mpv `http-header-fields` (read from `QWebEngineCookieStore`, which sees httpOnly cookies).
3. Audio and subtitle tracks come from mpv's `track-list` in native mode, so embedded
   subtitles work without any server support.

## Web changes

1. `web/src/player/engine.ts`: an `IPlayerEngine` interface (load, play, pause, seek,
   tracks, events).
2. Move the current `<video>` + hls.js code into `htmlEngine.ts`; add `nativeEngine.ts`
   wrapping `window.mediaNinja.player`.
3. `VideoPlayerPage` picks the engine once and only talks to the interface. Progress,
   intro/credits skip, post-play and next episode stay shared. (The earlier mpv work
   scattered `if (mpv)` branches through the page; don't repeat that.)
4. Native playback: the player page and `<html>` go transparent (`.mn-native-video`), and the
   quality/transcode menu is hidden. Tracks, subtitles, HDR badge and audio format come from mpv.
5. Fullscreen goes to `mediaNinja.window.setFullscreen`. WebEngine `fullScreenRequested` is
   also handled so trailers work.
6. Title bar: `mn-drag` mousedown → `window.startMove()`; double-click → maximise.
7. Settings page: a "Playback (desktop)" section, shown only when `mediaNinja.display` exists.
8. `types.ts`: extend the `mediaNinja` type.

## Phases

### Phase 0 — HDR test (go / no-go, ~2–3 days)
This is the uncertain part. Prove it before building anything else:
1. Native window, libmpv `vo=gpu-next gpu-api=d3d11`, play a 4K HDR10 HEVC MKV from X:.
   Confirm Windows reports HDR output, and that it looks right on the monitor and the TV.
2. HDR switching: turn Windows HDR on and off from code on the display under the window, on
   your Windows 11 build.
3. Transparent QtWebEngine window owned by the video window, loading `:3840`, with a few
   React controls drawn over the playing HDR video. Check that the UI looks normal (SDR
   white) over HDR video, that there's no tearing or stutter, and that GPU use is fine.
4. Drag/resize the pair windowed; fullscreen on the TV.
5. While here: check whether QtWebEngine's `<audio>` plays your music (stock builds lack
   AAC). If not, music also goes through mpv.

### Phase 1 — shell parity with Electron
- Window pair with frameless chrome, native resize borders, snap, shadow.
- Bridge: window controls, `pickFolder`, `startMove`, fullscreen.
- Server launcher (health check on `/api/health`, start the backend if it's down,
  configurable server URL), tray, single instance, remember window geometry.
- Dev: Vite URL plus `QTWEBENGINE_REMOTE_DEBUGGING=9223`.

### Phase 2 — native player
- `MpvPlayer`: observe `time-pos`, `duration`, `pause`, `paused-for-cache`, `eof-reached`,
  `track-list`, `video-params`; commands `loadfile` (with `start=`), `seek absolute`,
  `set aid/sid/volume`.
- Server `profile=native`; web engine refactor; local path vs HTTP + cookie.
- Check against the browser player: resume, intro/credits skip, next episode, post-play,
  progress saves.

### Phase 3 — Plex HTPC feature set
- HDR switching + metadata passthrough settings.
- Audio passthrough (WASAPI, `audio-spdif`), exclusive mode.
- Refresh-rate switching (e.g. 23.976 content → 23.976 Hz on the TV via
  `ChangeDisplaySettingsEx`, restored after).
- Subtitles: embedded + external `.srt/.ass` beside the file; style settings.
- Media keys / SMTC; prevent sleep while playing (`SetThreadExecutionState`).
- Per-app settings in `%APPDATA%\media-ninja\qt\`.

### Phase 4 — packaging
- `desktop-qt/scripts/pack.ps1`: Release build → `windeployqt` → copy `libmpv-2.dll` → zip
  (later an Inno Setup installer). Version from root `package.json`.

## Risks / things to know

- **The overlay window is the hard part.** Phase 0 exists to prove it. If the transparent
  WebEngine window over the HDR video misbehaves, the fallback for HDR playback is mpv's own
  controls in fullscreen (a Lua OSC such as uosc), with the React UI used for everything else.
- **Size**: QtWebEngine is Chromium, so the app is about 150–250 MB, the same as Electron.
- **Dolby Vision / HDR10+**: not available on Windows (same as Plex). DV plays as HDR10.
- **Windows 11 24H2 HDR APIs** changed; test HDR switching on your exact build.
- **Licensing**: libmpv builds are GPL/LGPL, Qt is LGPL. Fine for personal use.
- **Three runtimes**: every web change must keep browser, Electron and Qt working.
  Feature-detect `mediaNinja.player` / `mediaNinja.display`; never scatter `shell === 'qt'` checks.

## Reference

- Plex HTPC: Qt + web UI + mpv `gpu-next`, HDR switching + metadata passthrough.
- mpv manual: `vo=gpu-next`, `gpu-api=d3d11`, `target-colorspace-hint`, `--wid`,
  `audio-spdif`.
- Win32: `DisplayConfigGetDeviceInfo` / `DisplayConfigSetDeviceInfo` (advanced color / HDR state).
