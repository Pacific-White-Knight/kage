import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Tiny data cache: one entry per key, shared across screens. A screen visited again shows what it
 * had at once and refreshes it in the background when older than `staleMs`.
 */
interface IEntry<T> {
  data?: T;
  error?: string;
  at: number;
  promise?: Promise<T>;
}

const cache = new Map<string, IEntry<unknown>>();
const subscribers = new Map<string, Set<() => void>>();

const notify = (key: string) => subscribers.get(key)?.forEach((cb) => cb());

const load = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const entry = (cache.get(key) as IEntry<T> | undefined) ?? { at: 0 };
  if (entry.promise) return entry.promise;
  const promise = fn().then(
    (data) => {
      cache.set(key, { data, at: Date.now() });
      notify(key);
      return data;
    },
    (err: unknown) => {
      const prev = cache.get(key) as IEntry<T> | undefined;
      cache.set(key, { data: prev?.data, error: err instanceof Error ? err.message : String(err), at: Date.now() });
      notify(key);
      throw err;
    },
  );
  cache.set(key, { ...entry, promise });
  return promise;
};

/** Drop cached data (after a change on the server); keys starting with `prefix`. */
export const invalidate = (prefix: string) => {
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) {
      const entry = cache.get(key)!;
      cache.set(key, { data: entry.data, at: 0 });
      notify(key);
    }
  }
};

/** Put data into the cache (an action answered with the new state). */
export const setCached = <T>(key: string, data: T) => {
  cache.set(key, { data, at: Date.now() });
  notify(key);
};

export const useQuery = <T>(key: string | null, fn: () => Promise<T>, { staleMs = 60_000 }: { staleMs?: number } = {}) => {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [, bump] = useState(0);

  useEffect(() => {
    if (!key) return undefined;
    const cb = () => bump((n) => n + 1);
    if (!subscribers.has(key)) subscribers.set(key, new Set());
    subscribers.get(key)!.add(cb);
    const entry = cache.get(key);
    if (!entry || (!entry.promise && Date.now() - entry.at > staleMs)) {
      void load(key, () => fnRef.current()).catch(() => undefined);
    }
    return () => { subscribers.get(key)?.delete(cb); };
  }, [key, staleMs]);

  const reload = useCallback(() => {
    if (!key) return Promise.resolve(undefined);
    const entry = cache.get(key);
    if (entry) cache.set(key, { data: entry.data, at: 0 });
    return load(key, () => fnRef.current()).catch(() => undefined);
  }, [key]);

  const entry = key ? (cache.get(key) as IEntry<T> | undefined) : undefined;
  return {
    data: entry?.data,
    error: entry?.data === undefined ? entry?.error : undefined,
    loading: Boolean(key) && entry?.data === undefined && !entry?.error,
    reload,
  };
};
