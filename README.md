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

- API and (in production) the UI: `http://localhost:3840`
- Vite UI in development: `http://localhost:5173`

Open the Vite URL, create the first admin account, add a library folder, and scan.

```powershell
npm run dev:desktop
```

starts the Electron shell against the same server. Play in mpv is available there when `mpv` is on `PATH`.

## Data

Library database, posters, and transcode temps live in `%APPDATA%\media-ninja` unless `MEDIA_NINJA_DATA` is set.
