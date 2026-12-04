import { appUpdateFor, IAppRelease } from '@media-ninja/shared';
import * as Application from 'expo-application';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { useApi } from '@/lib/session';

/**
 * Updates this app from the server it's signed in to (server/src/updates: the server keeps a copy
 * of the newest release's APK). Checked when the app starts and comes back to the front, at most
 * every few hours. Installing downloads the APK and opens Android's installer: Android asks before
 * installing an app that didn't come from a store, the first time also to allow KageAmp to do it.
 * Same signing key as the installed release, so it installs over it and keeps the sign-in.
 */
const APP = 'kageamp';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** Intent.FLAG_GRANT_READ_URI_PERMISSION: the installer reads the APK through our content URI. */
const GRANT_READ = 0x1;

export type AppUpdateState =
  | { status: 'none' }
  | { status: 'available'; release: IAppRelease }
  | { status: 'downloading'; release: IAppRelease; progress: number | null }
  | { status: 'failed'; release: IAppRelease; message: string };

export const useAppUpdate = () => {
  const api = useApi();
  const [state, setState] = useState<AppUpdateState>({ status: 'none' });
  const checkedAt = useRef(0);
  /** Hidden for this run (Later). */
  const [hidden, setHidden] = useState<string | null>(null);

  const check = useCallback(async () => {
    if (Platform.OS !== 'android' || Date.now() - checkedAt.current < CHECK_EVERY_MS) return;
    checkedAt.current = Date.now();
    try {
      const release = appUpdateFor(await api.appReleases(), APP, Application.nativeBuildVersion);
      setState((s) => (s.status === 'downloading' ? s : release ? { status: 'available', release } : { status: 'none' }));
    } catch {
      checkedAt.current = 0; // an older server without /api/updates, or offline: ask next time
    }
  }, [api]);

  useEffect(() => {
    // A few seconds in, out of the way of starting up.
    const timer = setTimeout(() => { void check(); }, 5000);
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') void check(); });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [check]);

  const install = useCallback(async () => {
    if (state.status !== 'available' && state.status !== 'failed') return;
    const { release } = state;
    setState({ status: 'downloading', release, progress: 0 });
    try {
      const file = new File(Paths.cache, 'kageamp-update.apk');
      if (file.exists) file.delete();
      const got = await File.downloadFileAsync(api.absolute(release.url), file, {
        idempotent: true,
        onProgress: ({ bytesWritten, totalBytes }) => {
          setState({ status: 'downloading', release, progress: totalBytes > 0 ? bytesWritten / totalBytes : null });
        },
      });
      if (release.size && got.size !== release.size) throw new Error('The download was cut short');
      setState({ status: 'available', release });
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: got.contentUri,
        type: 'application/vnd.android.package-archive',
        flags: GRANT_READ,
      });
    } catch (err) {
      setState({ status: 'failed', release, message: err instanceof Error ? err.message : 'The update didn’t download' });
    }
  }, [api, state]);

  const visible = state.status !== 'none' && hidden !== state.release.version ? state : { status: 'none' as const };
  return { state: visible, install, later: () => { if (state.status !== 'none') setHidden(state.release.version); } };
};
