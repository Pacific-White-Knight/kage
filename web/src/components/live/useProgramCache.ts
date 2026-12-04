import { useCallback, useMemo, useReducer, useRef } from 'react';
import { getJson } from '../../api';
import { ILiveTvProgram } from '../../types';

/** Programs load in blocks of this much time, for the channels on screen. */
export const BLOCK_MS = 3 * 3600_000;
/** The guide runs this many blocks from its start. */
export const BLOCKS = 8;
/** Channels per programs request. */
const BATCH = 60;

export interface IProgramCache {
  origin: number;
  /** By channel, in start order. */
  sorted: Map<string, ILiveTvProgram[]>;
  byChannel: Map<string, Map<number, ILiveTvProgram>>;
  loaded: Set<string>;
  pending: Set<string>;
}

export const blockKey = (channelId: string, block: number) => `${channelId}@${block}`;

/**
 * The guide's programs, loaded as rows come into view: `want` asks the server for the blocks of
 * the given channels that aren't loaded or on their way, and the page redraws as they arrive.
 * A new `origin` (the guide starting from a later half hour) or `guideVersion` starts an empty cache.
 */
export const useProgramCache = (origin: number, guideVersion: string) => {
  // A new guide on the server (a refresh, new rules) starts an empty cache too.
  const cache = useMemo<IProgramCache>(
    () => ({ origin, sorted: new Map(), byChannel: new Map(), loaded: new Set(), pending: new Set() }),
    [origin, guideVersion], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const live = useRef(cache);
  live.current = cache;
  const [version, changed] = useReducer((n: number) => n + 1, 0);

  const want = useCallback((ids: string[], blocks: number[]) => {
    for (const block of blocks) {
      if (block < 0 || block >= BLOCKS) continue;
      const missing = ids.filter((id) => !cache.loaded.has(blockKey(id, block)) && !cache.pending.has(blockKey(id, block)));
      for (let i = 0; i < missing.length; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        for (const id of batch) cache.pending.add(blockKey(id, block));
        const from = cache.origin + block * BLOCK_MS;
        const params = `channels=${encodeURIComponent(batch.join(','))}&from=${from}&to=${from + BLOCK_MS}`;
        getJson<Record<string, ILiveTvProgram[]>>(`/api/livetv/programs?${params}`).then((found) => {
          if (live.current !== cache) return;
          for (const id of batch) {
            const key = blockKey(id, block);
            cache.pending.delete(key);
            cache.loaded.add(key);
            const programs = found[id] ?? [];
            if (!programs.length) continue;
            const byStart = cache.byChannel.get(id) ?? new Map<number, ILiveTvProgram>();
            for (const program of programs) byStart.set(program.start, program);
            cache.byChannel.set(id, byStart);
            cache.sorted.set(id, [...byStart.values()].sort((a, b) => a.start - b.start));
          }
          changed();
        }, () => {
          // Asked again when the rows next come into view.
          for (const id of batch) cache.pending.delete(blockKey(id, block));
        });
      }
    }
  }, [cache]);

  const blockOf = useCallback((ms: number) => Math.floor((ms - cache.origin) / BLOCK_MS), [cache]);

  return { cache, want, blockOf, version };
};
