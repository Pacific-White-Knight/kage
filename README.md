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
npm run dev:desktop
```

starts the Electron shell against the same server. It uses the same built-in player as the browser: direct play when the file is compatible, otherwise direct stream (video copied, audio and container converted) or a transcode.

## Production (Windows)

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
