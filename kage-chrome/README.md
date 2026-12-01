# Kage for Chrome

A small Chrome extension (Manifest V3, no build step, no dependencies) that sends your YouTube sign-in to **your own Kage server**, so the music downloads (Settings › Downloader › YouTube account) can use it: age-restricted tracks, fewer "not a bot" checks, Premium's 256 kbps audio.

What it can touch:

- **Cookies of youtube.com and google.com only** (`host_permissions`), read when you click *Send*.
- **Your Kage server only**, which Chrome asks you to allow when you sign in (`optional_host_permissions`).
- `storage`: the server address and a Kage session token (not your password).

It has no background script and runs nothing until you open it.

## Load it

1. Chrome › `chrome://extensions` › turn on **Developer mode**.
2. **Load unpacked** › pick this `kage-chrome` folder.
3. Optional but better: open the extension's **Details** and turn on **Allow in Incognito**.

## Use it

1. Click the Kage icon, enter the server address (the one in Kage's address bar, e.g. `http://localhost:18470`) and an **admin** username and password. Chrome asks to allow that one site.
2. Open an **Incognito** window, sign in at youtube.com, click Kage › **Send YouTube session to Kage**.
3. Close the Incognito window **without signing out** of YouTube.

Why Incognito: in your everyday window YouTube keeps refreshing the session cookies as you browse, so the copy Kage has stops working sooner. Sending from your normal window still works.

Remove the session any time in Kage: Settings › Downloader › YouTube account › Remove. *Sign out of Kage* in the popup ends the extension's Kage session.
