import type { ApiClient, ILiveTvProgram } from '@media-ninja/shared';
import { useCallback, useMemo, useReducer } from 'react';

/** Each request covers this much guide from now: enough for a long film on now, next and later. */
const SPAN_MS = 8 * 3600_000;
/** A channel is asked again once less than this much of its loaded guide is left. */
const REFILL_MS = 3 * 3600_000;
/** The server answers at most 120 channels per request. */
const BATCH = 100;

interface IEntry {
  programs: ILiveTvProgram[];
  /** The guide is loaded up to here (epoch ms). */
  until: number;
}

/**
 * The guide for the rows on screen: `want(ids)` loads the channels not loaded (or running out),
 * a batch per request, and the screen redraws as they arrive. `programs(id)` is undefined until then.
 * A new `guideVersion` (the server refreshed its guide) starts again from nothing.
 */
export const useLivePrograms = (api: ApiClient, guideVersion: string) => {
  const store = useMemo(
    () => ({ cache: new Map<string, IEntry>(), pending: new Set<string>() }),
    [guideVersion], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [version, changed] = useReducer((n: number) => n + 1, 0);

  const want = useCallback((ids: string[]) => {
    const now = Date.now();
    const { cache, pending } = store;
    const missing = [...new Set(ids)].filter((id) => !pending.has(id) && (cache.get(id)?.until ?? 0) - now < REFILL_MS);
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      for (const id of batch) pending.add(id);
      const until = now + SPAN_MS;
      api.livePrograms(batch, now, until).then((found) => {
        for (const id of batch) {
          pending.delete(id);
          cache.set(id, { programs: (found[id] ?? []).slice().sort((a, b) => a.start - b.start), until });
        }
        changed();
      }, () => {
        // Asked again when the rows next come into view (or the clock next ticks).
        for (const id of batch) pending.delete(id);
      });
    }
  }, [api, store]);

  const programs = useCallback((id: string) => store.cache.get(id)?.programs, [store]);

  return { want, programs, version };
};
