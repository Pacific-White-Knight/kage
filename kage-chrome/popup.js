// Kage for Chrome: sends this window's YouTube sign-in to your Kage server (Settings > Downloader
// > YouTube account), so its music downloads can use it. Reads cookies of youtube.com and
// google.com only (manifest host_permissions) and talks to no server but yours.

const DEFAULT_SERVER = 'http://localhost:18470';
/** Sign-in cookies: without one of these the window isn't signed in to YouTube. */
const AUTH_NAMES = ['SAPISID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-3PAPISID', 'LOGIN_INFO', 'SID'];

const $ = (id) => document.getElementById(id);

const show = (text, kind = '') => {
  $('status').textContent = text;
  $('status').className = `status ${kind}`;
};

const saved = () => chrome.storage.local.get(['server', 'token', 'username']);

/** The cookie store of the window the popup was opened from (Incognito has its own). */
const currentStore = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const win = await chrome.windows.getCurrent();
  const stores = await chrome.cookies.getAllCookieStores();
  const store = stores.find((row) => tab && row.tabIds.includes(tab.id)) || stores[0];
  return { storeId: store ? store.id : undefined, incognito: Boolean(win.incognito) };
};

const youtubeCookies = async (storeId) => {
  const lists = await Promise.all(['youtube.com', 'google.com'].map((domain) => chrome.cookies.getAll({ domain, storeId })));
  const seen = new Set();
  return lists.flat().filter((cookie) => {
    const key = `${cookie.domain}|${cookie.path}|${cookie.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** Netscape cookies.txt, the format yt-dlp reads (and Kage's upload accepts). */
const cookiesTxt = (cookies) => [
  '# Netscape HTTP Cookie File',
  '# From the Kage Chrome extension',
  ...cookies.map((c) => [
    `${c.httpOnly ? '#HttpOnly_' : ''}${c.domain}`,
    c.hostOnly ? 'FALSE' : 'TRUE',
    c.path,
    c.secure ? 'TRUE' : 'FALSE',
    c.session || !c.expirationDate ? '0' : String(Math.floor(c.expirationDate)),
    c.name,
    c.value,
  ].join('\t')),
  '',
].join('\n');

const render = async () => {
  const { server, token, username } = await saved();
  $('server').value = server || DEFAULT_SERVER;
  $('signin').hidden = Boolean(token);
  $('send').hidden = !token;
  $('who').textContent = token ? `${username} · ${new URL(server).host}` : '';
  if (!token) return;
  const { storeId, incognito } = await currentStore();
  const signedIn = (await youtubeCookies(storeId)).some((c) => AUTH_NAMES.includes(c.name));
  $('where').innerHTML = !signedIn
    ? 'This window isn’t signed in to YouTube. Open <strong>youtube.com</strong> here and sign in first.'
    : incognito
      ? 'From this <strong>Incognito</strong> window. Afterwards, close it without signing out of YouTube: the session then lasts longer.'
      : 'From your <strong>normal</strong> Chrome window. It works, but YouTube refreshes these as you browse, so they stop working sooner. For a longer-lasting session, allow Kage in Incognito, sign in to YouTube in an Incognito window and send from there.';
};

$('signin').addEventListener('submit', async (event) => {
  event.preventDefault();
  let origin;
  try {
    origin = new URL($('server').value.trim() || DEFAULT_SERVER).origin;
  } catch {
    show('That server address isn’t a web address (like the one in Kage’s address bar).', 'bad');
    return;
  }
  const username = $('username').value.trim();
  const password = $('password').value;
  if (!username || !password) {
    show('Enter your Kage username and password.', 'bad');
    return;
  }
  // Asked here (a click) so Chrome lets the extension reach only this one server.
  const allowed = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!allowed) {
    show('Kage needs permission to reach that server to sign in.', 'bad');
    return;
  }
  show('Signing in…');
  try {
    const res = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, client: 'app', deviceName: 'Kage Chrome extension' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
      show(data.message || `Sign-in failed (HTTP ${res.status})`, 'bad');
      return;
    }
    if (data.user?.role !== 'admin') {
      show('That account isn’t an admin: only admins can give Kage a YouTube session.', 'bad');
      return;
    }
    await chrome.storage.local.set({ server: origin, token: data.token, username: data.user.username || username });
    $('password').value = '';
    show('');
    await render();
  } catch (err) {
    show(`Couldn’t reach ${origin}: ${err.message}`, 'bad');
  }
});

$('sendBtn').addEventListener('click', async () => {
  const button = $('sendBtn');
  if (button.getAttribute('aria-busy') === 'true') return;
  const { server, token } = await saved();
  const { storeId } = await currentStore();
  const cookies = await youtubeCookies(storeId);
  if (!cookies.some((c) => AUTH_NAMES.includes(c.name))) {
    show('Not signed in to YouTube in this window: sign in on youtube.com, then try again.', 'bad');
    return;
  }
  button.setAttribute('aria-busy', 'true');
  show('Sending…');
  try {
    const res = await fetch(`${server}/api/music-downloads/youtube-cookies`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: cookiesTxt(cookies) }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      await chrome.storage.local.remove('token');
      show('Your Kage sign-in ran out: sign in again.', 'bad');
      await render();
      return;
    }
    if (!res.ok) {
      show(data.message || `Kage said no (HTTP ${res.status})`, 'bad');
      return;
    }
    show(`Sent: Kage now downloads as your YouTube account (${data.count} cookies).`, 'ok');
  } catch (err) {
    show(`Couldn’t reach ${server}: ${err.message}`, 'bad');
  } finally {
    button.removeAttribute('aria-busy');
  }
});

$('signout').addEventListener('click', async () => {
  const { server, token } = await saved();
  if (server && token) {
    await fetch(`${server}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  }
  await chrome.storage.local.remove(['token', 'username']);
  show('Signed out of Kage. The YouTube session already sent stays until you remove it in Settings.');
  await render();
});

void render().catch((err) => show(err.message, 'bad'));
