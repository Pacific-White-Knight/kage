import { useEffect } from 'react';
import { create } from 'zustand';
import { getJson } from '../api';
import { IMusicDownloads } from '../types';

/**
 * The music download queue (YouTube albums, admin only), live while something uses
 * useMusicDownloadsFeed: the navbar status, Downloads > Music and the soundtrack card share it.
 */
export const useMusicDownloads = create<{ data: IMusicDownloads | null }>()(() => ({ data: null }));

/** Something is running or waiting on a person (paused). */
export const musicDownloadsBusy = (data: IMusicDownloads | null) => Boolean(data && (data.paused || data.groups.some((group) => group.pending > 0)));

const BUSY_MS = 2500;
/** Idle: now and then, to notice work started elsewhere (another tab, the phone). */
const IDLE_MS = 30_000;

let users = 0;
let timer = 0;
let loading: Promise<void> | null = null;

const load = () => {
  loading ||= getJson<IMusicDownloads>('/api/music-downloads')
    .then((data) => { if (users) useMusicDownloads.setState({ data }); })
    .catch(() => undefined)
    .finally(() => { loading = null; });
  return loading;
};

const schedule = () => {
  window.clearTimeout(timer);
  if (!users) return;
  timer = window.setTimeout(() => { void load().then(schedule); }, musicDownloadsBusy(useMusicDownloads.getState().data) ? BUSY_MS : IDLE_MS);
};

/** Fetch now (after queueing, retrying, resuming…) and keep polling at the right pace. */
export const musicDownloadsRefresh = () => load().then(schedule);

export const useMusicDownloadsFeed = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled) return undefined;
    users += 1;
    if (users === 1) void musicDownloadsRefresh();
    return () => {
      users -= 1;
      if (users) return;
      window.clearTimeout(timer);
      useMusicDownloads.setState({ data: null });
    };
  }, [enabled]);
};
