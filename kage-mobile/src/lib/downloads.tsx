import { INativeDownload, IStorageInfo, KageNative, NativeDownloadState } from '@modules/kage-player';
import type { IMovieCard, ISeriesCard } from '@media-ninja/shared';
import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

import { useToast } from '@/components/Toast';

import { useOffline } from './connectivity';
import {
  IOfflineIndex, IStoredFile, offlineAdd, offlineIndex, offlineLoad, offlineRemoveFiles, offlineSetPlayback, TitleKind, titleKey,
  useOfflineIndex,
} from './offline-store';
import { useApi } from './session';

/**
 * Downloads on this device: the native engine's list (modules/kage-player, polled once a second
 * while something is in progress) joined with the offline store's metadata, plus the device's
 * download settings. Removing waits for the toast (3.5 s) so Undo can cancel it.
 */
const SETTINGS_KEY = 'mn.device.v1';
const NOTIFY_ASKED_KEY = 'mn.notifyAsked.v1';
const POLL_MS = 1000;
const UNDO_MS = 3500;

export type DlState = NativeDownloadState;

export interface IDlItem {
  id: string;
  file: IStoredFile;
  state: DlState;
  /** Bytes on the device so far. */
  bytes: number;
  /** The file's size. */
  size: number;
  done: boolean;
}

/** Streaming ceiling: 'original' plays every file as it is; '1080' / '720' convert only bigger files. */
export type StreamMax = 'original' | '1080' | '720';

export interface IDeviceSettings {
  /** Download over Wi-Fi only (design default: on). */
  wifiOnly: boolean;
  /** Remove an episode's download once it's watched (default off). */
  autoDelete: boolean;
  /** Streaming quality ceiling for this device (Settings → Playback). */
  streamMax: StreamMax;
}

const SETTINGS_DEFAULT: IDeviceSettings = { wifiOnly: true, autoDelete: false, streamMax: 'original' };

export interface IEnqueue {
  kind: TitleKind;
  detail: IMovieCard | ISeriesCard;
  fileIds: string[];
  /** "Severance · Season 2" for the toast. */
  label: string;
}

interface IDownloadsContext {
  /** Every download not being removed, by file id. */
  items: Record<string, IDlItem>;
  /** The file downloading right now (null while offline). */
  activeId: string | null;
  storage: IStorageInfo | null;
  settings: IDeviceSettings;
  setSetting: <K extends keyof IDeviceSettings>(key: K, value: IDeviceSettings[K]) => void;
  enqueue: (request: IEnqueue) => void;
  /** With the Undo toast; the files go when it closes. */
  remove: (ids: string[], label: string) => void;
  /** At once, no toast (watched episodes). */
  removeNow: (ids: string[]) => void;
  pause: (ids: string[]) => void;
  resume: (ids: string[]) => void;
  retry: (ids: string[]) => void;
  pauseAll: () => void;
  resumeAll: () => void;
}

const DownloadsContext = createContext<IDownloadsContext | null>(null);

/** One stored-file entry per file id, from the title's detail. */
const storedFiles = (kind: TitleKind, detail: IMovieCard | ISeriesCard, fileIds: string[]): IStoredFile[] => {
  const now = Date.now();
  if (kind === 'movie') {
    const movie = detail as IMovieCard;
    return (movie.files || []).filter((file) => fileIds.includes(file.id)).map((file) => ({
      fileId: file.id, titleKind: kind, titleId: movie.id, itemKind: 'movie', itemId: movie.id, size: file.size || 0, label: movie.title, addedAt: now,
    }));
  }
  const show = detail as ISeriesCard;
  return (show.seasons || []).flatMap((season) => season.episodes.flatMap((episode) => episode.files
    .filter((file) => fileIds.includes(file.id))
    .map((file): IStoredFile => ({
      fileId: file.id,
      titleKind: kind,
      titleId: show.id,
      itemKind: 'episode',
      itemId: episode.id,
      seasonNumber: season.seasonNumber,
      episodeNumber: episode.episodeNumber,
      size: file.size || 0,
      label: `${show.title} S${season.seasonNumber} · E${episode.episodeNumber}`,
      addedAt: now,
    }))));
};

/** "Severance · Season 2" or "Dune: Part Two": the group a file belongs to. */
const groupTitle = (data: IOfflineIndex, file: IStoredFile) => {
  const title = data.titles[titleKey(file.titleKind, file.titleId)];
  const name = title?.movie?.title || title?.show?.title || file.label;
  return file.itemKind === 'episode' && file.seasonNumber != null ? `${name} · Season ${file.seasonNumber}` : name;
};
const groupKey = (file: IStoredFile) => `${file.titleId}:${file.itemKind === 'episode' ? file.seasonNumber ?? '' : ''}`;

const notificationsAsk = async () => {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  const asked = await SecureStore.getItemAsync(NOTIFY_ASKED_KEY).catch(() => null);
  if (asked) return;
  await SecureStore.setItemAsync(NOTIFY_ASKED_KEY, '1').catch(() => {});
  await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => null);
};

export const DownloadsProvider = ({ children }: { children: ReactNode }) => {
  const api = useApi();
  const toast = useToast();
  const offline = useOffline();
  const index = useOfflineIndex();
  const [native, setNative] = useState<Record<string, INativeDownload> | null>(null);
  const [storage, setStorage] = useState<IStorageInfo | null>(null);
  const [hidden, setHidden] = useState<Record<string, true>>({});
  const [settings, setSettings] = useState<IDeviceSettings>(SETTINGS_DEFAULT);
  const previous = useRef<Record<string, INativeDownload> | null>(null);
  const reconciled = useRef(false);

  const refresh = useCallback(async () => {
    const [list, info] = await Promise.all([KageNative.downloadsList(), KageNative.storageInfo(), offlineLoad()]);
    const next = Object.fromEntries(list.map((row) => [row.id, row]));
    const data = offlineIndex();
    // Clean up once: store entries Media3 doesn't know, and Media3 downloads with no metadata.
    if (!reconciled.current && KageNative.available) {
      reconciled.current = true;
      const stale = Object.keys(data.files).filter((id) => !next[id]);
      if (stale.length) offlineRemoveFiles(stale);
      const orphans = list.map((row) => row.id).filter((id) => !data.files[id]);
      if (orphans.length) void KageNative.downloadRemove(orphans);
    }
    // "Severance · Season 2 downloaded" when a group's last file finishes.
    const before = previous.current;
    if (before) {
      for (const row of list) {
        if (row.state !== 'done' || !before[row.id] || before[row.id].state === 'done') continue;
        const file = data.files[row.id];
        if (!file) continue;
        const rest = Object.values(data.files).filter((other) => groupKey(other) === groupKey(file) && next[other.fileId]?.state !== 'done');
        if (!rest.length) toast(`${groupTitle(data, file)} downloaded`);
      }
    }
    previous.current = next;
    setNative(next);
    if (info) setStorage(info);
  }, [toast]);

  useEffect(() => {
    const first = setTimeout(() => { void refresh(); }, 0);
    const sub = KageNative.onDownloadsChanged(() => { void refresh(); });
    return () => {
      clearTimeout(first);
      sub?.remove();
    };
  }, [refresh]);

  useEffect(() => {
    void SecureStore.getItemAsync(SETTINGS_KEY).then((raw) => {
      if (!raw) return;
      const saved = { ...SETTINGS_DEFAULT, ...JSON.parse(raw) as Partial<IDeviceSettings> };
      setSettings(saved);
      void KageNative.setWifiOnly(saved.wifiOnly);
    }).catch(() => {});
  }, []);

  // Progress isn't evented: poll while something downloads (state changes are).
  const busy = Object.values(native || {}).some((row) => row.state === 'downloading');
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setActive(next === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!busy || !active) return;
    const timer = setInterval(() => { void refresh(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [busy, active, refresh]);

  const items = useMemo(() => {
    const out: Record<string, IDlItem> = {};
    for (const file of Object.values(index.files)) {
      if (hidden[file.fileId]) continue;
      const row = native?.[file.fileId];
      if (row?.state === 'removing') continue;
      const state: DlState = row?.state ?? 'queued';
      const size = file.size || row?.totalBytes || 0;
      const done = state === 'done';
      out[file.fileId] = { id: file.fileId, file, state, bytes: done ? size : Math.min(size || Infinity, row?.bytesDownloaded ?? 0), size, done };
    }
    return out;
  }, [index, native, hidden]);

  const activeId = offline ? null : Object.values(items).find((item) => item.state === 'downloading')?.id ?? null;

  const setSetting = useCallback(<K extends keyof IDeviceSettings>(key: K, value: IDeviceSettings[K]) => {
    setSettings((current) => {
      const next = { ...current, [key]: value };
      void SecureStore.setItemAsync(SETTINGS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
    if (key === 'wifiOnly') void KageNative.setWifiOnly(Boolean(value));
  }, []);

  const unhide = useCallback((ids: string[]) => setHidden((current) => {
    const next = { ...current };
    for (const id of ids) delete next[id];
    return next;
  }), []);

  const removeNow = useCallback((ids: string[]) => {
    if (!ids.length) return;
    void KageNative.downloadRemove(ids).then(refresh);
    offlineRemoveFiles(ids);
    unhide(ids);
  }, [refresh, unhide]);

  const remove = useCallback((ids: string[], label: string) => {
    if (!ids.length) return;
    setHidden((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, true as const])) }));
    const timer = setTimeout(() => removeNow(ids), UNDO_MS);
    toast(`Removed ${label} from this tablet`, () => {
      clearTimeout(timer);
      unhide(ids);
    });
  }, [removeNow, toast, unhide]);

  const enqueue = useCallback(({ kind, detail, fileIds, label }: IEnqueue) => {
    if (offline) {
      toast('Downloading needs a connection to your server');
      return;
    }
    const fresh = fileIds.filter((id) => !items[id]);
    const failed = fileIds.filter((id) => items[id]?.state === 'failed');
    const entries = storedFiles(kind, detail, fresh);
    toast(`Downloading ${label}`);
    // Metadata first, so the rows and buttons show at once.
    offlineAdd(api, kind, detail, entries);
    void (async () => {
      for (const entry of entries) {
        await KageNative.downloadStart(entry.fileId, api.absolute(`/api/stream/${encodeURIComponent(entry.fileId)}`), entry.label);
      }
      if (failed.length) await KageNative.downloadRetry(failed);
      void refresh();
      await notificationsAsk();
      // Playback info for each file (title, segments, next episode) while it downloads.
      for (const entry of entries) {
        try {
          offlineSetPlayback(entry.fileId, await api.videoPlayback(entry.fileId));
        } catch {
          /* rebuilt from the stored detail when needed */
        }
      }
    })();
  }, [api, items, offline, refresh, toast]);

  const after = useCallback((call: Promise<void>) => { void call.then(refresh); }, [refresh]);

  const value = useMemo<IDownloadsContext>(() => ({
    items,
    activeId,
    storage,
    settings,
    setSetting,
    enqueue,
    remove,
    removeNow,
    pause: (ids) => after(KageNative.downloadPause(ids)),
    resume: (ids) => after(KageNative.downloadResume(ids)),
    retry: (ids) => after(KageNative.downloadRetry(ids)),
    pauseAll: () => after(KageNative.downloadsPause()),
    resumeAll: () => after(KageNative.downloadsResume()),
  }), [items, activeId, storage, settings, setSetting, enqueue, remove, removeNow, after]);

  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>;
};

export const useDownloads = () => {
  const value = useContext(DownloadsContext);
  if (!value) throw new Error('useDownloads must be inside DownloadsProvider');
  return value;
};

/** True when the file is fully on this device. */
export const useIsDownloaded = (fileId: string | null | undefined) => {
  const { items } = useDownloads();
  return Boolean(fileId && items[fileId]?.done);
};
