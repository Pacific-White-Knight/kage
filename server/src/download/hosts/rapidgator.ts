import { hostUrlMatch } from '../url-extract';
import { HostAuthError, IHostAccount, IHostAdapter, IHostFileInfo, IHostSession } from './host-adapter';

const API = 'https://rapidgator.net/api/v2';

interface IRapidgatorBody {
  status?: number;
  details?: string;
  response?: Record<string, unknown>;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' ? value as Record<string, unknown> : null;

const asString = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

const asNumber = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const apiCall = async (path: string, params: Record<string, string>, method: 'GET' | 'POST' = 'GET'): Promise<IRapidgatorBody> => {
  const headers = { Accept: 'application/json' };
  let res: Response;
  if (method === 'POST') {
    res = await fetch(`${API}/${path}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
  } else {
    const url = new URL(`${API}/${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    res = await fetch(url, { method: 'GET', headers });
  }
  let body: IRapidgatorBody = {};
  try {
    body = await res.json() as IRapidgatorBody;
  } catch {
    throw new Error(`Rapidgator returned HTTP ${res.status}`);
  }
  return body;
};

const detailsOf = (body: IRapidgatorBody) => String(body.details || '').trim();

export class RapidgatorAdapter implements IHostAdapter {
  readonly id = 'rapidgator';
  readonly label = 'Rapidgator';

  matchUrl(url: string) {
    const hit = hostUrlMatch(url);
    if (hit.hostId !== this.id || !hit.fileId) return null;
    return { fileId: hit.fileId };
  }

  async login(account: IHostAccount, code?: string): Promise<IHostSession> {
    const params: Record<string, string> = { login: account.username, password: account.password };
    if (code?.trim()) params.code = code.trim();
    let body = await apiCall('user/login', params, 'POST');
    if (body.status !== 200) body = await apiCall('user/login', params, 'GET');
    const details = detailsOf(body).toLowerCase();
    if (body.status === 401 || details.includes('password') || details.includes('login')) {
      throw new HostAuthError(detailsOf(body) || 'Rapidgator login failed');
    }
    if (details.includes('2fa') || details.includes('two-factor') || details.includes('code')) {
      throw new HostAuthError(detailsOf(body) || 'Rapidgator needs a 2FA code', true);
    }
    const response = asRecord(body.response);
    const token = asString(response?.token) || asString(response?.session_id);
    if (body.status !== 200 || !token) {
      throw new HostAuthError(detailsOf(body) || 'Rapidgator login failed');
    }
    return { token };
  }

  async sessionValid(session: IHostSession): Promise<boolean> {
    try {
      const body = await apiCall('user/info', { token: session.token });
      return body.status === 200;
    } catch {
      return false;
    }
  }

  async fileInfo(session: IHostSession, _url: string, fileId: string): Promise<IHostFileInfo> {
    const body = await apiCall('file/info', { token: session.token, file_id: fileId });
    if (body.status === 404 || String(body.details || '').toLowerCase().includes('not found')) {
      return { online: false, fileId, name: null, size: null, error: detailsOf(body) || 'File not found on Rapidgator' };
    }
    if (body.status === 401) {
      return { online: false, fileId, name: null, size: null, error: 'Rapidgator session expired' };
    }
    const response = asRecord(body.response);
    const file = asRecord(response?.file) || response;
    const name = asString(file?.name) || asString(file?.filename);
    const size = asNumber(file?.size);
    if (body.status === 200 && (name || size)) {
      return { online: true, fileId, name, size };
    }
    return {
      online: false,
      fileId,
      name,
      size,
      error: detailsOf(body) || `Rapidgator status ${body.status ?? 'unknown'}`,
    };
  }

  async userInfo(session: IHostSession): Promise<{ premium: boolean; premiumUntil: string | null; trafficLeft: number | null }> {
    const body = await apiCall('user/info', { token: session.token });
    const response = asRecord(body.response);
    const user = asRecord(response?.user) || response;
    const traffic = asRecord(user?.traffic);
    const end = asNumber(user?.premium_end_time) ?? asNumber(user?.premiumEndTime);
    const premiumUntil = end
      ? new Date(end > 1e12 ? end : end * 1000).toISOString()
      : null;
    const trafficLeft = asNumber(traffic?.left)
      ?? asNumber(user?.traffic_left)
      ?? asNumber(response?.traffic_left);
    const premium = Boolean(user?.is_premium || user?.premium || (end && end > 0));
    return { premium, premiumUntil, trafficLeft };
  }

  async directUrl(session: IHostSession, fileId: string): Promise<string> {
    const body = await apiCall('file/download', { token: session.token, file_id: fileId });
    const response = asRecord(body.response);
    const url = asString(response?.download_url) || asString(asRecord(response?.file)?.download_url);
    if (body.status !== 200 || !url) {
      throw new Error(detailsOf(body) || 'Rapidgator did not return a download URL');
    }
    return url;
  }
}
