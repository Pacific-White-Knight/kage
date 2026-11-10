# desktop-qt

> **Legacy, kept for reference.** Superseded by [desktop-electron](../desktop-electron/README.md)
> (Electron + mpv): QtWebEngine 6 shows black squares / stale frames on NVIDIA GPUs in every
> graphics mode (see PLAN.md). Renamed from `desktop-qt`; a rebuild needs a fresh CMake configure
> (delete `build/`, whose cache holds the old path). No root npm scripts any more: run
> `scripts\build.ps1`, `scripts\run.ps1` and `scripts\pack.ps1` in this folder.

Qt 6 + libmpv desktop app (Plex HTPC style). Design and phases: [PLAN.md](PLAN.md).

## Setup (once)

- Visual Studio Build Tools with "Desktop development with C++" (MSVC x64, Windows 11 SDK 26100).
- CMake and Ninja on PATH (`pip install cmake ninja` works).
- Qt 6.8.3 for MSVC with WebEngine, into `C:\Qt` (or set `QT_DIR`):
  ```
  pip install aqtinstall
  python -m aqt install-qt windows desktop 6.8.3 win64_msvc2022_64 -m qtwebengine qtwebchannel qtpositioning -O C:/Qt
  ```
  Run it from a folder you can write to (aqt writes its log to the current folder).
- libmpv: `scripts\fetch-libmpv.ps1` downloads shinchiro's `mpv-dev-x86_64` into `third_party/mpv`
  (gitignored) and generates `mpv.lib` for MSVC. `build.ps1` runs it if it's missing.

## Build and run

```
npm run build:qt                      # desktop-qt/scripts/build.ps1 (RelWithDebInfo, build/dev)
npm run dev:qt                        # the app, UI from http://127.0.0.1:18470
npm run dev:qt -- --ui http://127.0.0.1:5174      # UI from the Vite dev server
npm run dev:qt -- --play "Y:\path\file.mkv"       # Phase 0 overlay test page over a playing file
npm run dev:qt -- --hdr-info                      # displays and their HDR state
```

### Installer

```
npm run pack:qt        # -> desktop-qt/build/installer/MediaNinja-Setup-<version>.exe
```

Needs Inno Setup 6 (`winget install JRSoftware.InnoSetup --scope user`). The installed app talks
to `http://192.168.1.100:18470` (`server.url` next to the exe; `pack.ps1 -ServerUrl <url>` to
change it). Per-user install, no admin prompt.

Other options: `--fullscreen`, `--start <seconds>`, `--overlay`, `--mpv name=value` (repeatable,
e.g. `--mpv mute=yes`). Log: `%APPDATA%\media-ninja\qt\qt.log`. Web profile (login, saved
filters): `%APPDATA%\media-ninja\qt\web`. DevTools for the web UI: `http://127.0.0.1:9223`.

## Layout

- `src/VideoWindow` — native window mpv renders into (owner, in the taskbar).
- `resources/qml/UiWindow.qml` — transparent, frameless QtWebEngine window on top (owned).
- `src/WindowPair` — keeps the two windows together (move, resize, minimise, maximise, fullscreen).
- `src/MpvPlayer` — libmpv: `vo=gpu-next`, `gpu-api=d3d11`, `hwdec=d3d11va`, events to the bridge.
- `src/HdrSwitch` — Windows "Use HDR" per display (24H2 DisplayConfig calls, older fallback).
- `src/DisplayMode` — while playing: HDR on for HDR video, refresh rate matched to the frame
  rate; both put back on stop / quit (Settings > Playback).
- `src/Bridge` + `resources/js/bridge-shim.js` — `window.mediaNinja` over QWebChannel.
- `resources/phase0/overlay.html` — the Phase 0 HDR/overlay test page.
