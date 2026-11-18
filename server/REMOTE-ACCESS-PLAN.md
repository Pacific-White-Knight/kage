# Remote access and security (plan)

Decided 2026-11-17:

- **Nothing is exposed to the internet.** No port forwarding, no Cloudflare Tunnel, no public domain.
- **At home:** browsers, the desktop app and the LG TV app (`../kage-tv`) reach the server over the
  home network (`http://<pc-lan-ip>:18470`).
- **Away from home:** an Android tablet at another location reaches the server over **Tailscale**
  (a private WireGuard network). kage-mobile and KageAmp run on it.
- If a public endpoint is ever needed later (Samsung/LG TVs at other locations, friends without
  Tailscale), every item in phases 0 and 2 must be done first, and it is a separate decision.

## Phase 0: security fixes (do first, needed even on the home network)

**Status 2026-11-18:** items 1–5 implemented (6 left as is, by decision). Tests: `npm test -w server`
(`test/security.test.ts`: encoded traversal, private-address and origin checks). What was done:
1. `library/image-path.ts`: `kind` whitelist, id/file limited to `[A-Za-z0-9._-]` (no leading dot, no
   `..`, no Windows device names), resolved path must stay under `<data>/images/`; else 404.
2. `POST /api/auth/switch`: an admin target needs `password`; app sessions (Bearer, `client: 'app'`)
   can't switch into admin at all (sign in as the admin instead). Web "Who is watching?" asks for it.
3. `auth/auth-throttle.ts`: 5 per minute per address and per account (username / target profile) on
   login, setup and switch; failed sign-ins, failed admin switches and rate-limit hits go to the
   activity log (source `Auth`). Admin passwords need 12+ characters when set (existing ones are
   not forced to change).
4. CORS: credentials only for the request's own host and `localhost`/`127.0.0.1`/`[::1]` origins;
   everything else gets `*` without credentials.
5. Setup only from loopback, RFC 1918, link-local, Tailscale (100.64.0.0/10, fd7a:…) or IPv6 ULA.

Ordered by severity. Each one is a real problem today for anyone on the network who has (or
guesses) a login.

1. **Path traversal in `GET /api/images/:kind/:id/:file`** (`library.service.ts`, `imagePath`).
   The params are joined into a path without checks, and Express decodes `%2F`, so
   `/api/images/..%2F..%2F..%2FWindows/System32/drivers%2Fetc%2Fhosts` resolves to
   `C:\Windows\System32\drivers\etc\hosts` (checked 2026-11-17 against the same route shape in a
   throwaway Express app). Any signed-in user can read any file the server process can: the
   database, `config.json` (API keys), download host passwords.
   Fix: whitelist `kind`, reject `..`, `/`, `\` in `id`/`file`, then check that the resolved path
   still starts with `<data>/images/`. Add a test with encoded traversal attempts.
2. **Profile switch reaches admin without a password** (`POST /api/auth/switch`). Any session,
   including a member's or a TV's, can switch to the admin user.
   Fix: switching into an admin profile needs that admin's password (or a PIN); switching to
   member profiles stays free. Long-lived device sessions (TV) never become admin.
3. **No login rate limit.** Add `@nestjs/throttler` on `login`, `setup` and `switch`
   (for example 5 tries per minute per IP and per username), and log failed logins to the activity
   log. Raise the minimum password length for admins (12+).
4. **CORS reflects any origin with credentials** (`main.ts`). Allow credentials only for the
   server's own origin and `localhost` dev ports. Apps that use Bearer tokens (KageAmp,
   kage-mobile, kage-tv packaged on webOS where the origin is `null`/`file://`) keep working
   without credentials.
5. **`/api/auth/setup` is open whenever the user table is empty.** Allow it only from loopback or
   private-network addresses.
6. **`GET /api/auth/status` lists every username without login.** Acceptable on a LAN-only server;
   revisit if anything becomes public.

Also:
- Check Windows Firewall: port 18470 allowed on the **Private** profile and the Tailscale
  interface only, not Public. Confirm the home network is marked Private.
  **Checked 2026-11-18: not done.** The Ethernet network is categorized **Public**, and every
  installed `node.exe` (nvm v16–v24, HTTP Toolkit) has an inbound allow rule on Public, all ports.
- Reserve the server PC's IP in the router (DHCP reservation) so the TV's saved address stays valid.
- `npm audit` for server dependencies; keep backups of `%APPDATA%\media-ninja`.
  **Ran 2026-11-18** (`--omit=dev`): multer DoS (high, fixed in `@nestjs/platform-express` ≥ 11.2.9;
  `npm install` hit an npm internal error, retry), music-metadata infinite loops on crafted files
  (high, needs 8 → 12 major), tar via bcrypt's installer (install time only; bcrypt 6 drops it),
  typeorm/glob/minimatch (moderate, typeorm 1.x major).

## Phase 1: Tailscale for the tablet at the remote location

1. Install Tailscale on the server PC (runs as a Windows service, survives logout).
2. Install Tailscale on the tablet from the Play Store, sign in.
   - If the tablet belongs to someone else, prefer **sharing only the server PC** with their
     Tailscale account over adding the tablet to your tailnet.
3. In the Tailscale admin console:
   - **Disable key expiry** for the server PC and the tablet (default expiry is 180 days).
   - Turn on **MagicDNS**; the server becomes `http://<pc-name>:18470`.
   - **Access rule:** the tablet may reach only `<server-pc>:18470`, nothing else (no file shares,
     no RDP).
4. On the tablet: Android settings → VPN → Tailscale → **Always-on VPN**. (Android allows one VPN at
   a time; Tailscale only carries tailnet traffic, the tablet's normal browsing is unaffected.)
5. Give the person using the tablet a **member** account (not admin).
6. kage-mobile and KageAmp: set the server address to the Tailscale name. Plain `http://` is fine,
   traffic inside Tailscale is already encrypted.
7. Test from the remote location: browse, direct play of a 1080p and a 4K file, transcoded playback at a
   lower quality, a download to the tablet (kage-mobile downloads are the best way to watch big
   files over a slow upload).

Nice to have later:
- Apps try the home LAN address first and fall back to the Tailscale name (useful for a device that
  moves between locations). Not needed for a tablet that stays at the remote location.
- A default "remote" streaming quality based on the home upload speed.

## Phase 2: session hygiene (before or alongside the TV app)

- **Sessions page** in the web UI: list sessions per user (device name, created, last seen), revoke
  one or all. Needs `lastSeenAt` on `Session`.
- Store session tokens hashed (SHA-256) instead of in plain text, so a leaked database copy can't
  be used to sign in.
- Device sessions (TV, tablet) can be limited to playback and browsing scopes; admin endpoints
  reject them.
- Cap concurrent transcodes per user.

## Open questions

- Who uses the tablet at the remote location: you, or a remote user (their own Tailscale account or
  yours)?
- Home upload speed (decides the default remote quality).
