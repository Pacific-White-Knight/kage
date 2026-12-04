---
title: Kage gets ffmpeg for you
apps: server
---
You no longer need to install ffmpeg yourself. When the server doesn't find a full ffmpeg, it downloads one the first time it starts (Jellyfin's ffmpeg, about a minute) and uses it as soon as it's ready.

- **Settings → Server** shows the download's progress, which ffmpeg is in use, and **Try again** if the download failed
- The tray icon says **Getting ffmpeg...** meanwhile, and only warns you if the download failed
- An ffmpeg you installed yourself is still used when it has everything Kage needs
