import { ApiClient, ApiError } from '@media-ninja/shared';
import { Directory, File, Paths } from 'expo-file-system';

import { offlinePatchPlayback } from './offline-store';

/**
 * Resume points and watched marks made while the server can't be reached, kept in
 * `offline/pending.json` and sent oldest first once it can. Only the newest change per item is kept.
 */
type ItemKind = 'movie' | 'episode';

interface IPendingProgress {
  type: 'progress';
  itemKind: ItemKind;
  itemId: string;
  positionSeconds: number;
  durationSeconds: number;
  watched?: boolean;
  at: number;
}

interface IPendingWatched {
  type: 'watched';
  itemKind: ItemKind;
  itemId: string;
  watched: boolean;
  at: number;
}

type Pending = IPendingProgress | IPendingWatched;

const ROOT = new Directory(Paths.document, 'offline');
const FILE = new File(ROOT, 'pending.json');

let queue: Record<string, Pending> | null = null;
let flushing = false;

const load = () => {
  if (queue) return queue;
  try {
    queue = FILE.exists ? JSON.parse(FILE.textSync()) as Record<string, Pending> : {};
  } catch {
    queue = {};
  }
  return queue;
};

const save = () => {
  try {
    if (!ROOT.exists) ROOT.create({ intermediates: true, idempotent: true });
    FILE.writeSync(JSON.stringify(queue || {}));
  } catch {
    /* kept in memory until the next save */
  }
};

const put = (key: string, entry: Pending) => {
  const current = load();
  // The newest change wins; it keeps the item's place in line.
  current[key] = { ...entry, at: current[key]?.at ?? entry.at };
  save();
};

/** No HTTP answer (status 0), or a server error: worth trying again later. */
const retryable = (err: unknown) => !(err instanceof ApiError) || err.status === 0 || err.status >= 500;

export const pendingCount = () => Object.keys(load()).length;

/** A resume point (or the end of a title, with `watched`). Queued when offline or the request can't get through. */
export const progressSave = (
  api: ApiClient,
  offline: boolean,
  body: { itemKind: ItemKind; itemId: string; positionSeconds: number; durationSeconds: number; watched?: boolean },
): Promise<unknown> => {
  // The downloaded copy's resume point follows, online or not.
  offlinePatchPlayback(body.itemKind, body.itemId, {
    positionSeconds: body.positionSeconds, durationSeconds: body.durationSeconds, ...(body.watched != null ? { watched: body.watched } : {}),
  });
  const local = () => put(`p:${body.itemKind}:${body.itemId}`, { type: 'progress', ...body, at: Date.now() });
  if (offline) {
    local();
    return Promise.resolve();
  }
  return api.progressSave(body).catch((err: unknown) => {
    if (retryable(err)) local();
  });
};

/** Watched / unwatched. Queued when offline or the request can't get through. */
export const watchedSave = (api: ApiClient, offline: boolean, itemKind: ItemKind, itemId: string, watched: boolean): Promise<unknown> => {
  offlinePatchPlayback(itemKind, itemId, watched ? { watched } : { watched, positionSeconds: 0 });
  const local = () => put(`w:${itemKind}:${itemId}`, { type: 'watched', itemKind, itemId, watched, at: Date.now() });
  if (offline) {
    local();
    return Promise.resolve();
  }
  return api.watchedSet(itemKind, itemId, watched).catch((err: unknown) => {
    if (retryable(err)) local();
    else throw err;
  });
};

/** Sends what's queued, oldest first; stops at the first request that can't get through. */
export const pendingFlush = async (api: ApiClient) => {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    const entries = Object.entries(load()).sort(([, a], [, b]) => a.at - b.at);
    for (const [key, entry] of entries) {
      try {
        if (entry.type === 'watched') await api.watchedSet(entry.itemKind, entry.itemId, entry.watched);
        else {
          await api.progressSave({
            itemKind: entry.itemKind, itemId: entry.itemId, positionSeconds: entry.positionSeconds, durationSeconds: entry.durationSeconds,
            ...(entry.watched != null ? { watched: entry.watched } : {}),
          });
        }
      } catch (err) {
        if (retryable(err)) break;
      }
      delete load()[key];
      save();
      sent += 1;
    }
  } finally {
    flushing = false;
  }
  return sent;
};
