# desktop-qt — Qt + libmpv desktop app, Plex HTPC style (plan)

> **Legacy, kept for reference.** Superseded by [desktop-electron](../desktop-electron/README.md)
> (Electron + mpv): QtWebEngine 6 shows black squares / stale frames on NVIDIA GPUs in every
> graphics mode (see PLAN.md). Renamed from `desktop-qt`; a rebuild needs a fresh CMake configure
> (delete `build/`, whose cache holds the old path). No root npm scripts any more: run
> `scripts\build.ps1`, `scripts\run.ps1` and `scripts\pack.ps1` in this folder.

Status (2026-11-08): **All phases done (0–4) except the items under "Deferred (later)".
Installer: `npm run pack:qt`.** The shell builds and runs (`npm run build:qt`,
`npm run dev:qt`; see README.md); results and deferred items under each phase. Electron (`desktop-electron-legacy/`) is still the app
in daily use. The plan was also updated for the web and server changes since 2026-11-07 (see
"What changed since the first draft" at the end).

A second desktop shell next to `desktop/` (now `desktop-electron-legacy/`) (Electron), modelled on **Plex HTPC**:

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

- **As built (2026-11-08):** the UI window is the app's real window (taskbar button, focus) and
  is frameless the way Electron is: it keeps `WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX |
  WS_MAXIMIZEBOX`, `WM_NCCALCSIZE` makes the whole window client area (maximised: the monitor's
  work area), `WM_NCHITTEST` gives resize edges. So Windows supplies the min/max animations,
  Snap / Win+arrows, and drag-down-to-restore. Dragging the web title bar posts
  `WM_NCLBUTTONDOWN(HTCAPTION)`, i.e. Windows' own move loop. The video window is a tool window
  (no taskbar button, `WS_EX_NOACTIVATE`) kept at the UI's client rect, directly below it in
  z-order, on every `WM_WINDOWPOSCHANGED`, and hidden while the UI is minimised.
- Tried and rejected: mpv as a *child* window of the UI window. Qt's DirectComposition content
  draws below child windows, so the video covered the whole UI.
- First version: video window as the owner (taskbar) and a frameless popup UI window owned by
  it. Owned windows stay above their owner for free, but popups get no animations, snap or
  drag-to-restore.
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
| UI | Existing `web/` app | Prod `http://127.0.0.1:18470` (the server serves the built `web/dist`; rebuild `web/` after UI changes), dev Vite `http://127.0.0.1:5174`. Same override as Electron: `MEDIA_NINJA_URL`, or `server.url` next to the exe. |
| Web profile | **Persistent** named `QWebEngineProfile`, stored under `%APPDATA%\media-ninja\qt\web\` | The Qt 6 default profile is off-the-record. The app keeps the `mn_session` login cookie and per-user filters/sorts (`localStorage` key `mn-views`), and both must survive restarts. |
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

Keep the shape Electron exposes (`desktop-electron-legacy/src/preload/index.ts`), and add `player` and `display`:

```ts
window.mediaNinja = {
  isDesktop: true,
  shell: 'qt',                          // Electron sets 'electron'
  pickFolder(): Promise<string | null>,
  onClipboardUrls(cb: (urls: string[]) => void): () => void,  // download grabber; returns unsubscribe
  window: { minimize, maximize /* toggles */, close, startMove, setFullscreen(on), isFullscreen },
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
  `DocumentCreation`, so `window.mediaNinja` exists before React boots. This matters:
  `web/src/main.tsx` adds the `mn-desktop` class to `<html>` only if `window.mediaNinja`
  exists at startup. That class turns on the desktop title bar (`mn-drag` regions), and
  `WindowControls` shows only when `mediaNinja.window` exists.
- `time` events are throttled to about 4 per second.

## Server changes (small)

1. `GET /api/playback/:fileId?profile=native` (the route exists; add the profile) → always
   `mode: 'direct'`, never starts HLS. Same extras (segments, next episode, title), plus the
   local `path` and `hdrKind`. `hdrKind` is already stored per file (`media_files.hdrKind`,
   from ffprobe).
2. mpv opens the **local path directly** when it exists on this machine. Every library path
   is now a local drive letter (`X:` movies, `Y:` and `Z:` series; `\\<server>\Y` was rewritten
   to `Y:` on 2026-11-07), so this is the normal case. Fallback: `/api/stream/:fileId`, with
   the `mn_session` cookie passed through mpv `http-header-fields` (read from
   `QWebEngineCookieStore`, which sees httpOnly cookies).
   mpv's reads skip the server's per-drive read limit (`server/src/common/drive-limit.ts`,
   2 reads per drive). That's fine: heavy jobs run 2–6 AM, and playback's own `probe` is
   deliberately not limited either.
3. Audio and subtitle tracks come from mpv's `track-list` in native mode, so embedded
   subtitles work without any server support.

## Web changes

1. `web/src/player/engine.ts`: an `IPlayerEngine` interface (load, play, pause, seek,
   tracks, events).
2. Move the current `<video>` + hls.js code into `htmlEngine.ts`; add `nativeEngine.ts`
   wrapping `window.mediaNinja.player`.
3. `VideoPlayerPage` picks the engine once and only talks to the interface. Progress,
   intro/credits skip, post-play and next episode stay shared. (The earlier mpv work
   scattered `if (mpv)` branches through the page; don't repeat that.) Keep the page's
   current Up Next behaviour: the series stays loaded across episodes, so the next
   episode's thumbnail is always there.
4. Native playback: the player page goes transparent (`.mn-native-video`), and the
   quality/transcode menu is hidden. Tracks, subtitles, HDR badge and audio format come from mpv.
   Every opaque layer must clear, not just `<html>`: `body` and the layout root have
   `bg-bg`, and pages scroll inside `[data-app-scroll]` (`components/Layout.tsx`).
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
3. Transparent QtWebEngine window owned by the video window, loading `:18470`, with a few
   React controls drawn over the playing HDR video. Check that the UI looks normal (SDR
   white) over HDR video, that there's no tearing or stutter, and that GPU use is fine.
   Also scroll the Movies page (about 1,100 posters) in the transparent window at 150%
   scaling on the 5120-px-wide display, and check it stays about as smooth as Electron.
   A per-pixel-transparent window costs extra compositing, and a slow library is a no-go
   even if video is perfect. See "Web rendering rules".
4. Drag/resize the pair windowed; fullscreen on the TV.
5. While here: check whether QtWebEngine's `<audio>` plays your music (stock builds lack
   AAC). If not, music also goes through mpv.

**Results (2026-11-08, RTX 5090, LG UltraGear+ 5120×2160 at 150%, Windows 11 build 26200):**

| Test | Result |
|---|---|
| libmpv `gpu-next` + `d3d11` + `d3d11va`, HDR10 HEVC from `Y:` | Plays; output `p010`, `pq` / `bt.2020`, 1000-nit metadata passed through. Looked like real HDR to the user. |
| HDR switching from code (24H2 `DISPLAYCONFIG_DEVICE_INFO_SET_HDR_STATE`) | On and off work; state restored on exit. `GET_ADVANCED_COLOR_INFO_2` reports HDR separately from advanced colour. |
| Transparent QtWebEngine window over the video | Works; SDR white looks normal over HDR video. Qt makes it a layered window (`WS_EX_LAYERED`). |
| Drag / resize / fullscreen of the pair | Smooth. Dropped/delayed frames rise during resizes and fullscreen toggles (swapchain rebuilds). Steady-state drops not measured yet; refresh-rate switching (Phase 3) should help, since this display runs 165 Hz for 23.976 fps content. |
| Movies page (1,100 posters) in the transparent window | Smooth by hand. Login and saved filters survive a restart (persistent profile works). |
| QtWebEngine codecs | MP3, FLAC, Opus, Vorbis, WAV yes. **No AAC, ALAC or H.264.** 49 of ~1,480 music tracks are `.m4a` and won't play in `<audio>`, so music needs mpv or a server transcode for those. |

Gotchas found:
- DevTools' `Input.synthesizeScrollGesture` crashes QtWebEngine 6.8.3 (access violation in
  `Qt6WebEngineCore.dll`). Benchmark with JS-driven scrolling instead.
- Chromium throttles windows it thinks are hidden (rAF at 66–200 ms when the app sits behind
  another maximised window). Only measure with the Qt window in front.
- `aqtinstall` 3.3 failed to read the download index for Qt 6.11.3; 6.8.3 (the planned LTS) installs fine.
- shinchiro's package has no MSVC import library; `scripts/fetch-libmpv.ps1` builds `mpv.lib`.

### Phase 1 — shell parity with Electron
- Window pair with frameless chrome, native resize borders, snap, shadow.
- Bridge: window controls, `pickFolder`, `startMove`, fullscreen, and `onClipboardUrls`.
  Electron watches the clipboard for download links and pushes them to the page; do the
  same with `QClipboard::dataChanged`.
- Server launcher (health check on `/api/health`, start the backend if it's down,
  configurable server URL), retry the first page load while the server boots (Electron
  retries 20 times), tray, single instance, remember window geometry.
- **Done (2026-11-08):** single running copy (`QLocalServer` named from the data folder; a
  second launch brings the window to the front and exits), tray icon (Show / Quit), app
  icon (window, taskbar, exe via `resources/app.rc`; own taskbar id `com.kage.qt`),
  remembered geometry, server URL (`MEDIA_NINJA_URL` / `server.url`), first-load retries,
  Electron-style frameless window (see Window architecture).
- **Deferred:** starting the server when it's down; Windows 11 snap-layout flyout on the
  maximise button (`HTMAXBUTTON`).
- Persistent web profile (see Decisions). Check that login and saved filters survive a restart.
- Dev: Vite URL plus `QTWEBENGINE_REMOTE_DEBUGGING=9223`. The scroll and frame-time checks
  used on Electron (DevTools protocol on port 9222) work the same way on 9223.

### Phase 2 — native player
- `MpvPlayer`: observe `time-pos`, `duration`, `pause`, `paused-for-cache`, `eof-reached`,
  `track-list`, `video-params`; commands `loadfile` (with `start=`), `seek absolute`,
  `set aid/sid/volume`.
- Server `profile=native`; web engine refactor; local path vs HTTP + cookie.
- Check against the browser player: resume, intro/credits skip, next episode, post-play,
  progress saves.

**Done (2026-11-08):**
- Server: `/api/playback/:fileId?profile=native` → always `direct`, with `file.path`,
  `hdrKind`, the requested `startSeconds`, segments and next episode.
- Web: `web/src/player/engine.ts` (`IPlayerEngine`), `htmlEngine.ts` (the old `<video>` +
  hls.js code, moved as-is), `nativeEngine.ts` (mpv over the bridge). `VideoPlayerPage` picks
  one at mount (`window.mediaNinja.player` present → native) and only talks to the interface.
  Native: no quality ladder; audio switches in place (server track N = mpv `aid` N+1);
  subtitles listed from mpv's `track-list` (embedded + `.srt` beside the file).
- `html.mn-native-video` (set by the native engine) makes `html`, `body` and `#root`
  transparent. On `/play` the layout renders only the player and the floating window buttons,
  so nothing else needs hiding. The player itself gets an alpha-1/255 backdrop: fully
  transparent pixels pass the mouse through to the video window, so the controls never
  came back after fading.
- **The document must be see-through from the start** (`html.mn-qt`, set in `main.tsx`:
  `html`/`body` transparent, the app's background painted on `#root`). If `html`/`body` start
  opaque and only turn transparent when the player opens, QtWebEngine keeps stale pixels in the
  areas that became see-through: the player froze on the previous page's (or the loader's)
  last frame over the video, while controls still drew on top. Reloading straight onto `/play`
  hid the bug. Found with the user, 2026-11-08.
- Element fullscreen paints Chromium's black `::backdrop`, which hid the video (audio went on);
  native mode makes it transparent (`index.css`).
- No `backdrop-filter` in the Qt app (`html.mn-qt *`): on the see-through page, the blurred
  sticky library filter row left stale compositor frames after heavy scrolling, and posters
  flashed over it. Found with the user by toggling the blur live over DevTools.
- `MN_QT_DIAG=1` logs the UI window's frames per second; the native engine logs `[native]`
  steps (load, file opened, ready, buffering, error) into `qt.log`.
- Engines have `start()`/`destroy()`, and `start()` works again after `destroy()`: React
  StrictMode (dev builds) mounts, unmounts and remounts the player.
- Qt: the transparent UI window is a standard layered window, like Plex's (Qt 5, a layered UI
  over a separate `Plex Inner` video window). `QT_QPA_DISABLE_REDIRECTION_SURFACE=1`
  (DirectComposition) was used at first and removed. On NVIDIA GPUs (RTX 4090 at 120 Hz, RTX
  5090) it showed black squares that only went away on redraw, and stale frames that made
  scrolling jump up and down. Qt's own source marks that switch "use it with care".
- The UI window is layered now, and DWM draws no frames for layered windows. Windows can then fall
  back to painting a classic grey frame and caption buttons; this showed on the 4090 PC after
  leaving fullscreen. `WindowPair` swallows `WM_NCPAINT` / `WM_NCUAHDRAWCAPTION` /
  `WM_NCUAHDRAWFRAME` (like Chromium) and runs another `SWP_FRAMECHANGED` after fullscreen exits.
  Fullscreen and maximize round trips look clean on the 5090 PC with or without that fix.
- That wasn't enough: Windows still paints the old-style frame into the window's GDI surface,
  underneath Qt's alpha swapchain. Those pixels have zero alpha and don't show, until a snap
  (drag to an edge, Win+arrow), maximise or fullscreen switch copies them in visibly: a grey
  "Media Ninja" title bar and light blue frame edges, often where the window was before, over the
  see-through player, until a restart (worse on the 4090). Reproduced on the 5090 PC with
  Win+Left / Win+Up (about 2 in 3 tries). DWM transitions off, `SWP_NOCOPYBITS` and dropping
  `WS_EX_LAYERED` (then the frame shows all the time; the alpha swapchain alone is see-through)
  didn't fix it. `WindowPair::backgroundWipe` fills that surface with black (GDI writes zero
  alpha, so transparent) 120 ms and 720 ms after the window last moved or resized: 0 of 7 snaps
  and maximises left a ghost in both modes.
- Losing focus (clicking another app) paints the inactive title bar there too, even with
  `WM_NCACTIVATE` lParam -1; the wipe also runs right after `WM_NCACTIVATE`.
- Windows 11 kept the rounded corners and 1 px outline (`DWMWA_WINDOW_CORNER_PREFERENCE` set in
  `frameStyleApply`) on the fullscreen window; fullscreen sets them square with no outline. The
  page hides its own minimise / maximise / close while it's fullscreen (`WindowControls`).
- Settings > Playback > Graphics (qt.ini `[graphics] mode`): standard / opengl, applied as env
  vars before Qt starts. OpenGL fixed the black squares on the RTX 4090. Pages-with-OpenGL
  (`--use-angle=gl`) and pages-without-GPU (`--disable-gpu`, which crashed on the 4090) were tried
  and dropped. A rare ~0.5 s flicker remains on the 4090 at the start of middle-click autoscroll.
  It's most likely the same handoff bug, which shows up more with frames coming back to back. These modes exist for the NVIDIA black-square bug (QTBUG-123181 /
  QTBUG-129721). A mode that never draws a frame falls back to standard on the next launch. The
  tray also has "Reset graphics and restart".
- The mode was first offered as "Direct3D 12" (`QSG_RHI_BACKEND=d3d12`). QtWebEngine can't share
  frames with D3D12, so Qt Quick quietly ran on OpenGL (`QSG_INFO=1`: "Creating QRhi with backend
  OpenGL"). It's named OpenGL now; a saved `d3d12` reads as `opengl`. `qt.log` names the API Qt
  Quick really runs on ("Qt Quick graphics API").
- Why Plex (Qt 5.15) has no artifacts: Qt 5 hands web frames over as OpenGL textures in one
  shared context, capped at 60 fps. Qt 6 shares them from Chromium's GPU process through D3D11,
  and that handoff shows unfinished or old frames on NVIDIA: QTBUG-142355 (RTX 5080, Windows 11,
  opaque view; still in 6.11 / 6.12; workarounds `QSG_RHI_BACKEND=opengl` or
  `--disable-gpu-compositing`), QTBUG-129721 (open), QTBUG-127911 (transparent layers). So an
  opaque UI window alone wouldn't fix it. A third mode, `vulkan`, is offered for the 4090 to try
  (pages draw, video shows through, fullscreen gets the same 1 px inset as OpenGL). The frame-rate
  toggle is labelled "Match the display's refresh rate"; off caps pages at 60 fps.
- OpenGL fullscreen on the RTX 4090: black video, controls still visible. An OpenGL surface that
  exactly covers the monitor gets presented straight to the screen by the NVIDIA driver, past the
  compositor, so the page's see-through areas are black. In OpenGL mode the UI's client area is 1 px
  short of the screen in fullscreen (`WM_NCCALCSIZE`), like Qt's own `setHasBorderInFullScreen`.
- Starting maximised (saved state) or `--fullscreen` crashed every time, in every mode: heap
  corruption. The slot that clears the graphics "trial" on the first frame disconnected itself
  by hand, but a queued connection had several frames queued already (a maximised start swaps a
  few at once), and the second run double-freed. Now `Qt::SingleShotConnection`. It looked like a
  D3D12 cold-start crash on the 4090: the restarted run wasn't maximised, the next cold start was,
  and deleting the data folder only "fixed" it by forgetting the maximised state.
- `qt.log` gets a crash report (exception code and call stack, with function names where a
  .pdb is present) from `AppLog`'s unhandled-exception and vectored handlers.
- QtWebEngine renders at 60 fps whatever the display. Its offscreen `ui::Compositor` never gets
  vsync parameters, so Chromium's frame clock stays at the 60 Hz default; there is no switch for
  it. On 120/165 Hz displays each frame then shows for an uneven 2 or 3 refreshes, which made
  scrolling judder. Fix: `--disable-frame-rate-limit` ("Smooth scrolling on high refresh rate
  displays", on by default), and Qt shows the newest frame at each refresh.
  - Side effect: any running CSS animation redraws back to back. The music equalizer took about
    2.8 CPU cores, against 0.2 with the cap.
  - `bridge-shim.js` pauses endless keyframe animations and steps their `currentTime` from a
    timer at the display's refresh rate. That brought the equalizer down to 0.4 cores. Idle cost
    is ~0 either way.
  - The proper fix (vsync parameters for that compositor) needs a patched QtWebEngine.
- Shell: plays the local path when it exists, else `/api/stream` with the web profile's
  cookies (`QWebEngineCookieStore`, httpOnly included) in mpv `http-header-fields`.
- HDR: the native engine turns Windows HDR on for HDR10 / Dolby Vision / HLG files and puts it
  back when leaving the player (and on exit). Pulled forward from Phase 3; no setting yet.
- Music in Qt: `/api/audio/:id?aac=0` converts `.m4a`/`.aac` to MP3 when the player has no AAC.
- Tested in the Qt app: local HDR10 file from 10:00, clock, pause, seek, audio/subtitle lists,
  leaving stops mpv and restores the page. Browser engine re-tested in headless Edge: direct
  play, pause, seek, and HLS resume at 20:00.

**Known:** while playing there's no title bar to drag (the floating window buttons are there);
Back or Esc leaves the player. Direct-play starts of some MP4s wait for the 12 s fallback in headless
Edge (buffered ranges report empty at `canplaythrough`); the logic is unchanged from before
the refactor.

### Phase 3 — Plex HTPC feature set

**Done (2026-11-08):**
- `src/DisplayMode`: when mpv reports a new video (`video-params`), Windows HDR goes on for
  PQ/HLG (from what mpv decodes, not the server's label), and the refresh rate is matched:
  the highest mode at the same resolution that's an exact multiple of `container-fps`
  (NTSC rates from `DEVMODE` read as x*1000/1001). `ChangeDisplaySettingsEx(CDS_FULLSCREEN)`,
  i.e. temporary. Both are put back on stop (`playerStop`), an SDR file after an HDR one, and
  quit.
- Settings > **Playback** tab (shown only when `mediaNinja.display.settings` exists): auto HDR,
  HDR metadata to the display (`target-colorspace-hint`), match refresh rate, passthrough
  (`audio-spdif=ac3,eac3,dts`, off by default: soundbars decode DD/DD+/DTS; TrueHD and
  DTS-HD MA need HDMI to a receiver), subtitle size (`sub-scale` 0.75–1.5). Saved in
  `%APPDATA%\media-ninja\qt\qt.ini` `[playback]`, applied to mpv at once.
- Subtitles: embedded and `.srt/.ass` beside the file already come from mpv (Phase 2).
- Found: the user's monitor (5120x2160) only offers 60, 100 and 165 Hz, so refresh matching
  only helps 25/50 fps there (→ 100 Hz); films stay at 165 Hz with `display-resample`. It's
  for TVs with 23.976/24 Hz modes. G-Sync/VRR would be the monitor's route (not done).

**Deferred:**
- Media keys / SMTC; prevent sleep while playing (`SetThreadExecutionState`).
- Exclusive-mode audio.

### Phase 4 — packaging

**Done (2026-11-08):** `npm run pack:qt` (`scripts/pack.ps1`): release build → staging folder
(`windeployqt --qmldir`, `libmpv-2.dll`, the VC++ runtime DLLs app-local, `server.url` =
`http://192.168.1.100:18470`) → Inno Setup 6 (`installer/media-ninja-qt.iss`) →
`build/installer/MediaNinja-Setup-<version>.exe`. Version from root `package.json`.
Per-user install (`%LOCALAPPDATA%\Programs\Media Ninja`, no admin), Start menu + optional
desktop shortcut with AppUserModelID `com.kage.qt`, uninstaller, launch at the end; a new
version clears the old files first; `%APPDATA%\media-ninja\qt` (login, settings) is kept.
~138 MB installer, ~410 MB installed (QtWebEngine and libmpv are most of it). Release builds
don't open the DevTools port unless `QTWEBENGINE_REMOTE_DEBUGGING` is set (dev builds do).
Checked: the staged app runs with Qt off `PATH` and loads the UI from the server URL.

Not tested yet: playing on a second PC, where the library paths don't exist and mpv streams
`/api/stream` with the web profile's cookies (built in Phase 2, never run for real).

## Deferred (later)

- Media keys / SMTC; prevent sleep while playing (`SetThreadExecutionState`; check whether
  embedded mpv's `stop-screensaver` already covers it).
- Exclusive-mode audio.
- Start the server when it's down (Electron does this).
- Windows 11 snap-layout flyout on the maximise button (`HTMAXBUTTON`).
- A "server address" prompt instead of the `server.url` file baked into the installer.
- G-Sync / VRR as the monitor's alternative to refresh-rate switching.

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

## Web rendering rules (learned on Electron, apply to QtWebEngine too)

QtWebEngine is Chromium (Qt 6.8 ships Chromium 122), so what made Electron choppy will make
Qt choppy. Measured on the Movies page at 150% scaling, these were fixed on 2026-11-08:

- **Big grids are virtualized.** Movies, TV, Music albums/artists and the Tracks list render
  only the rows near the screen (`web/src/components/VirtualGrid.tsx`, `@tanstack/react-virtual`).
  Rendering all ~1,100 posters (21k DOM nodes) gave about 25 fps on a fast scroll.
- **No animations running under a scroll if avoidable.** Any running animation made Chromium
  rebuild its layers every frame. The skeleton shimmer is now transform-only, and
  `ArtImage` always removes its skeleton after the fade. Poster fade-in is kept by choice:
  dropping it, or making poster skeletons static, would take a fast fling from about 30 to
  about 70 fps.
- **Sticky bars: no negative margins.** A `-1px` top margin on the sticky library toolbar
  left a strip of posters showing above it at 150% scaling, only on the real screen; DevTools
  protocol screenshots looked clean. Check sticky bars by eye on the real display.
- The toolbar's `backdrop-filter` blur costs about 10% of frames on a fast fling. It's kept
  for the look. Drop it first if the transparent Qt window needs headroom.
- Posters are served as WebP at the size shown (`web/src/lib/art.ts` → server `?w=&f=webp`).
  QtWebEngine decodes WebP, so nothing to change.

## What changed since the first draft (2026-11-08)

- Prod UI URL is `:18470` (was written as `:3840`).
- Bridge gained `onClipboardUrls` (download grabber) in Electron; Qt must match.
- Per-user view state (`mn-views`) and the login cookie need a persistent web profile.
- Library paths are all local drive letters (`X:`, `Y:`, `Z:`), so mpv direct-opens files.
- Server already has `hdrKind` per file and a per-drive read limit for background jobs.
- The web app scrolls inside `[data-app-scroll]` under a fixed header, not the window.
- Library grids are virtualized; rendering rules above.
- Phase 0 adds a library scroll test in the transparent UI window.

## Reference

- Plex HTPC: Qt + web UI + mpv `gpu-next`, HDR switching + metadata passthrough.
- mpv manual: `vo=gpu-next`, `gpu-api=d3d11`, `target-colorspace-hint`, `--wid`,
  `audio-spdif`.
- Win32: `DisplayConfigGetDeviceInfo` / `DisplayConfigSetDeviceInfo` (advanced color / HDR state).
