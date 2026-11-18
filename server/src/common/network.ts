import net from 'net';

/** `::ffff:192.168.1.5` → `192.168.1.5`; drops an IPv6 zone (`fe80::1%eth0`). */
export const addressNormalize = (raw: string | undefined | null): string => {
  let ip = (raw || '').trim().toLowerCase();
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  return ip;
};

const ipv4Parts = (ip: string): number[] => ip.split('.').map(Number);

/**
 * Loopback, LAN (RFC 1918), link-local, Tailscale (100.64.0.0/10 and fd7a:115c:a1e0::/48, inside
 * fc00::/7) and IPv6 unique-local / link-local addresses. Anything else counts as the internet.
 */
export const addressIsPrivate = (raw: string | undefined | null): boolean => {
  const ip = addressNormalize(raw);
  if (net.isIPv4(ip)) {
    const [a, b] = ipv4Parts(ip);
    if (a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::1') return true;
    const first = parseInt(ip.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
    return false;
  }
  return false;
};

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether a cross-origin browser request may carry the session cookie: only the server's own
 * origin (same host:port as the request's Host header) and localhost dev servers (Vite on :5173).
 * Bearer-token apps (KageAmp, kage-mobile, a packaged webOS app with origin `null`) don't need this.
 */
export const originIsTrusted = (origin: string | undefined | null, host: string | undefined | null): boolean => {
  if (!origin || origin === 'null') return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (LOCAL_HOSTNAMES.has(url.hostname)) return true;
  return Boolean(host) && url.host.toLowerCase() === String(host).toLowerCase();
};
