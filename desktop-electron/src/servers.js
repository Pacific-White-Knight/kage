// Which Kage server the app shows. Nothing is built in: the first launch uses a server running on
// this PC if there is one, else the connect page (connect/connect.html) lists the servers that
// answer on the local network (server/src/config/discovery.ts) and takes a typed address.
// The choice is kept in <userData>/server.json.
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DISCOVERY_PORT = 18471;
const DEFAULT_PORT = 18470;
const LOCAL_URL = `http://127.0.0.1:${DEFAULT_PORT}`;

/** "192.168.1.5" → http://192.168.1.5:18470; a full URL keeps its scheme and port; null if it isn't one. */
const serverUrlNormalize = (input) => {
  let text = String(input || '').trim();
  if (!text) return null;
  const bare = !/^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  if (bare) text = `http://${text}`;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (bare && !url.port) url.port = String(DEFAULT_PORT);
  return `${url.protocol}//${url.host}`;
};

/** Is a Kage server answering at this address? { ok, error } */
const serverCheck = async (url, timeoutMs = 3000) => {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, error: `It answered with HTTP ${res.status}: not a Kage server?` };
    const body = await res.json().catch(() => null);
    if (!body || body.ok !== true || !('ffmpeg' in body)) return { ok: false, error: 'Something answered, but it isn’t a Kage server.' };
    return { ok: true };
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return { ok: false, error: timedOut ? 'No answer: is the server running, and is this PC on the same network?' : 'Couldn’t connect: is the server running at that address?' };
  }
};

// Where to ask: everyone on each network this PC is on, plus this PC itself.
const broadcastTargets = () => {
  const targets = new Set(['255.255.255.255', '127.0.0.1']);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || !a.netmask) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      targets.add(ip.map((part, i) => (part & mask[i]) | (~mask[i] & 255)).join('.'));
    }
  }
  return [...targets];
};

const isLoopback = (address) => address.startsWith('127.');

/**
 * The Kage servers that answer within `ms`: [{ url, name, port, version, local }]. A server on
 * this PC answers through 127.0.0.1 and its network address: it's listed once, as 127.0.0.1.
 */
const serverDiscover = (ms = 1500) => new Promise((resolve) => {
  const found = new Map();
  let socket;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    try { socket.close(); } catch { /* closed */ }
    resolve([...found.values()].sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name)));
  };
  try {
    socket = dgram.createSocket('udp4');
  } catch {
    resolve([]);
    return;
  }
  socket.on('message', (message, from) => {
    let reply;
    try { reply = JSON.parse(message.toString('utf8')); } catch { return; }
    if (!reply || reply.kage !== 'server' || !Number.isInteger(reply.port)) return;
    const name = String(reply.name || from.address).slice(0, 80);
    const key = `${name}:${reply.port}`;
    const local = isLoopback(from.address);
    if (found.has(key) && !local) return;
    found.set(key, {
      url: `http://${from.address}:${reply.port}`,
      name,
      port: reply.port,
      version: String(reply.version || '').slice(0, 40),
      local,
    });
  });
  socket.on('error', finish);
  socket.bind(0, () => {
    try { socket.setBroadcast(true); } catch { /* still asks 127.0.0.1 */ }
    const ask = Buffer.from(JSON.stringify({ kage: 'discover', v: 1 }));
    for (const target of broadcastTargets()) socket.send(ask, DISCOVERY_PORT, target, () => { /* unreachable network: ignore */ });
  });
  setTimeout(finish, ms);
});

const savedFile = (userData) => path.join(userData, 'server.json');

/** { url, name?, port? } or null */
const serverSaved = (userData) => {
  try {
    const saved = JSON.parse(fs.readFileSync(savedFile(userData), 'utf8'));
    const url = serverUrlNormalize(saved && saved.url);
    return url ? { ...saved, url } : null;
  } catch {
    return null;
  }
};

const serverSave = (userData, server) => {
  const entry = { url: server.url, ...(server.name ? { name: server.name } : null), ...(server.port ? { port: server.port } : null) };
  fs.writeFileSync(savedFile(userData), JSON.stringify(entry, null, 2));
};

module.exports = { DEFAULT_PORT, LOCAL_URL, serverCheck, serverDiscover, serverSave, serverSaved, serverUrlNormalize };
