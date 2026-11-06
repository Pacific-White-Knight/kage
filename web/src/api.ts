const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { credentials: 'include', ...init, headers });
  if (res.status === 401) {
    if (!path.startsWith('/api/auth/')) {
      window.dispatchEvent(new Event('mn:unauthorized'));
    }
    throw new Error('Unauthorized');
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = await res.json();
      message = data.message || data.error || message;
    } catch {
      /* ignore */
    }
    throw new Error(Array.isArray(message) ? message.join(', ') : String(message));
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
};

export const getJson = <T>(path: string) => api<T>(path);
export const sendJson = <T>(path: string, method: string, body?: unknown) => api<T>(path, {
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const postJson = <T>(path: string, body?: unknown) => sendJson<T>(path, 'POST', body);
export const putJson = <T>(path: string, body?: unknown) => sendJson<T>(path, 'PUT', body);
export const deleteJson = <T>(path: string) => sendJson<T>(path, 'DELETE');

export const postForm = <T>(path: string, form: FormData) => api<T>(path, { method: 'POST', body: form });
