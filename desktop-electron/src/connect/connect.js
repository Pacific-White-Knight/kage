// The connect page (main.js connectShow): pick a Kage server found on the network or type one.
const api = window.mediaNinja;
const $ = (id) => document.getElementById(id);

$('min').addEventListener('click', () => api.window.minimize());
$('max').addEventListener('click', () => api.window.maximize());
$('close').addEventListener('click', () => api.window.close());

const failed = new URLSearchParams(location.search).get('failed');
if (failed) {
  $('failed').textContent = `Couldn’t reach the server at ${failed}. It may be turned off, or this PC is on another network. Pick another server or try again.`;
  $('failed').hidden = false;
}

const busy = (button, on) => {
  button.setAttribute('aria-busy', on ? 'true' : 'false');
  button.disabled = on;
};

const use = async (server, button, errorEl) => {
  busy(button, true);
  if (errorEl) errorEl.hidden = true;
  const result = await api.server.use(server);
  // On success the app is already loading the server's page.
  if (!result.ok) {
    busy(button, false);
    const target = errorEl || $('manualError');
    target.textContent = result.error || 'Couldn’t connect.';
    target.hidden = false;
  }
};

const serverRow = (server) => {
  const li = document.createElement('li');
  const text = document.createElement('div');
  text.className = 'server-text';
  const name = document.createElement('div');
  name.className = 'server-name';
  name.textContent = server.name;
  if (server.local) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'This PC';
    name.append(badge);
  }
  const url = document.createElement('div');
  url.className = 'server-url';
  url.textContent = server.url;
  text.append(name, url);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'primary';
  button.textContent = 'Connect';
  button.addEventListener('click', () => use(server, button, $('manualError')));
  li.append(text, button);
  return li;
};

let scanning = false;
const scan = async () => {
  if (scanning) return;
  scanning = true;
  $('searching').hidden = false;
  $('none').hidden = true;
  $('servers').replaceChildren();
  const servers = await api.server.discover().catch(() => []);
  $('searching').hidden = true;
  $('servers').replaceChildren(...servers.map(serverRow));
  $('none').hidden = servers.length > 0;
  scanning = false;
};
$('rescan').addEventListener('click', scan);

$('manual').addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = $('address').value.trim();
  const button = $('manual').querySelector('button');
  if (!address) {
    $('manualError').textContent = 'Type the server’s address first, for example the one its tray icon shows.';
    $('manualError').hidden = false;
    $('address').focus();
    return;
  }
  busy(button, true);
  $('manualError').hidden = true;
  const check = await api.server.check(address);
  if (!check.ok) {
    busy(button, false);
    $('manualError').textContent = check.error;
    $('manualError').hidden = false;
    return;
  }
  busy(button, false);
  await use({ url: check.url }, button, $('manualError'));
});

if (failed) $('address').value = failed;
void scan();
