# desktop-electron

**Kage**, the desktop app: the web UI in Electron, with mpv playing every file directly
underneath the player page (no transcoding, hardware decoding, HDR out as HDR when Windows HDR is
on). It replaced the Qt + libmpv app (`desktop-qt-legacy/`), whose QtWebEngine showed black
squares on NVIDIA GPUs, and the first Electron app (`desktop-electron-legacy/`), which played through `<video>`.

## How it works

- One frameless, **see-through** Electron window loads the web UI from the server.
- `mpv.exe` runs as a **child window** of it (`--wid`), below Chromium's content. On the player
  page the web UI's native engine (`web/src/player/nativeEngine.ts`) makes the page see-through,
  so the React controls draw over the video. Clicks over the video still go to the page.
  Chromium draws straight to its own window: no frame handoff. The child window moves, snaps,
  maximises and goes fullscreen with the app window by itself.
- `src/preload.js` gives the page the same `window.mediaNinja.player` API as desktop-qt-legacy's bridge.
  `src/mpv.js` drives mpv over its JSON IPC pipe, with the same options and event names as
  desktop-qt-legacy's `MpvPlayer`.
- Local files play from disk when the path exists on this PC; otherwise the stream URL plays
  with the login cookie (`Cookie:` header from Electron's session).

Subtitles (`src/subtitle-place.js`): "In the black bars" centres each subtitle line in the bottom
bar of a widescreen film, from mpv's bar size, the line count and the track's style (ASS header or
mpv's text style); while the player's controls show, subtitles move up above them. Blu-ray picture
subtitles keep the disc's placement (stretched to the window).

Also: Settings > Playback (audio passthrough, subtitle size and position; `playback.json`), tray icon
(Show / Quit), copied rapidgator links go to the page, one running copy, window size and
position remembered, its own taskbar identity. Snapping: drag to the left / right edge or a
corner, Win+Left / Win+Right (`win32.js` adds `WS_THICKFRAME`, which Electron leaves off
transparent windows; Chromium's occlusion check is off, or it stopped drawing the page).
Maximising by dragging to the top edge doesn't work; the maximise button does.

Not in yet: switching Windows HDR on/off and matching the refresh rate (desktop-qt-legacy's
`DisplayMode`; HDR video still goes out as HDR when Windows HDR is already on), auto-update.

## Run

```
npm install
npm run fetch:mpv      # vendor/mpv: shinchiro's mpv build 20261109 (pinned; -Tag latest for newer)
npm start              # the saved server, else one on this PC or the network, else asks (MEDIA_NINJA_URL overrides)
npm run pack           # dist/Kage-Setup-<version>.exe, no server built in (-ServerUrl pre-sets one)
```

From a VS Code terminal, clear `ELECTRON_RUN_AS_NODE` first (`pack.ps1` does), or Electron
starts as plain Node. `MN_DEVTOOLS=1` opens DevTools on port 9225; `MN_USER_DATA` points the
profile elsewhere. Logs: `app.log` and `mpv.log` in `%APPDATA%\Kage`.

`spike/spike.js` is the first experiment (transparent window + mpv child, hit-testing and
captures); it uses `koffi` too.
