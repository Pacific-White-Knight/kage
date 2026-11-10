# Media Ninja

A home media server for movies, TV, and music. One Nest process on this PC owns the library, metadata, and ffmpeg. Local accounts keep separate watch history. Away from home, reach it with Tailscale.

## Requirements

- Node 20+
- ffmpeg and ffprobe on `PATH` (a full build with `zscale`, not `ffmpeg-static`)
- A [TMDB API key](https://www.themoviedb.org/settings/api) for movie and TV metadata

## Run

```powershell
cd path\to\kage
npm install
$env:TMDB_API_KEY = "your-key"
npm run dev
```

- API and (in production) the UI: `http://localhost:18470`
- Vite UI in development: `http://localhost:5173`

Open the Vite URL, create the first admin account, add a library folder, and scan.

```powershell
npm run setup:desktop    # once: the app's packages and the mpv player (vendor/mpv)
npm run dev:desktop      # the desktop app against http://127.0.0.1:18470
npm run pack:desktop     # desktop-electron/dist/Kage-Setup-<version>.exe
```

The desktop app, **Kage**, is `desktop-electron/`: the web UI in Electron, with mpv playing every file directly underneath the player page (no transcoding; HDR goes out as HDR when Windows HDR is on). See [desktop-electron/README.md](desktop-electron/README.md). Set `MEDIA_NINJA_URL` to point it at another server or the Vite UI.

Kept for reference only, with no root scripts: `desktop/` (the first Electron shell, playing through the browser's `<video>` with direct stream or transcode) and `desktop-qt-legacy/` (Qt + libmpv; dropped because QtWebEngine shows black squares on NVIDIA, see its PLAN.md).

## Production on this PC

The backend runs by itself from `%LOCALAPPDATA%\MediaNinja\current` (started when you log in by the
"Media Ninja Server" task, restarted if it crashes), separate from the repo. Same data folder
(`%APPDATA%\media-ninja`) and port as the dev server, so only one runs at a time.

```powershell
npm run server:stop        # before developing; then npm run dev (or the VS Code dev task)
npm run server:deploy      # after testing: build, copy, restart (goes back if it won't start)
npm run server:rollback    # back to the previous version
npm run server:start       # start again without deploying
npm run server:status      # what's running, which version
```

The same steps are VS Code tasks ("Backend Dev · …", "Backend Production · …"). Details:
`scripts/backend-prod.ps1`.

## Production (Windows, another PC)

`npm run pack` builds a deployable tree (no git repo, no TypeScript):

- `release/media-ninja/` — run from here
- `release/media-ninja-0.1.0-win-x64.zip` — copy that file to another PC

The target machine still needs **Node 20+** and a **full ffmpeg** on `PATH`. Database, keys, and posters stay in `%APPDATA%\media-ninja`, not in the zip.

```powershell
npm run pack
Expand-Archive .\release\media-ninja-0.1.0-win-x64.zip -DestinationPath "$env:LOCALAPPDATA\MediaNinja"
cd $env:LOCALAPPDATA\MediaNinja
.\scripts\install-backend-autostart.ps1
```

That registers the logon task against the extracted copy, not the git checkout. Electron is a client of `http://127.0.0.1:18470` and is not inside this zip.

## Data

Library database, posters, and transcode temps live in `%APPDATA%\media-ninja` unless `MEDIA_NINJA_DATA` is set.
