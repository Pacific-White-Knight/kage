import { useEffect } from 'react';
import { create } from 'zustand';
import { getJson } from '../api';

/** A release note (server/src/updates/release-notes.ts). */
export interface IReleaseNote {
  id: string;
  date: string;
  title: string;
  apps: string[];
  body: string;
  /** History only: the version it came in, and when (null: before the server kept track). */
  version?: string | null;
  arrivedAt?: number | null;
}

export type ServerInstallState = 'idle' | 'downloading' | 'waiting' | 'installing' | 'failed';

/** GET /api/updates (server/src/updates/updates.service.ts). */
export interface IUpdatesStatus {
  checkedAt: number | null;
  checking: boolean;
  error: string | null;
  settings: { auto: boolean };
  /** The task window, "02:00–05:00", when automatic updates install. */
  window: string | null;
  server: {
    kind: 'installer' | 'docker' | 'source';
    version: string | null;
    commit: string | null;
    latest: { version: string; commit: string | null; size: number | null } | null;
    available: boolean;
    install: {
      state: ServerInstallState;
      version?: string;
      auto?: boolean;
      done?: number;
      total?: number;
      bytesPerSecond?: number;
      verified?: boolean;
      reasons?: string[];
      message?: string;
      failedStep?: 'download' | 'verify' | 'install';
      since?: number;
    };
    last: { from: string | null; to: string; ok: boolean; at: number; message?: string; logTail?: string } | null;
    notes: IReleaseNote[];
  };
  apps: Array<{ app: string; name: string; version: string; size: number | null; url: string; ready?: boolean }>;
}

interface IServerUpdateStore {
  status: IUpdatesStatus | null;
  /** Installing and the server stopped answering: it's restarting into the new version. */
  restarting: boolean;
  /** The server came back still on the old version. */
  restartFailed: boolean;
  set: (status: IUpdatesStatus) => void;
}

/** The server's update, live (admins). Filled while something uses useServerUpdateFeed. */
export const useServerUpdate = create<IServerUpdateStore>()((set) => ({
  status: null,
  restarting: false,
  restartFailed: false,
  set: (status) => set({ status }),
}));

let users = 0;
let source: EventSource | null = null;
let retry = 0;

const pull = () => getJson<IUpdatesStatus>('/api/updates')
  .then((status) => { if (users) useServerUpdate.setState({ status }); return status; });

/**
 * While the server restarts into the update: asks it (no sign-in) until it answers. The new
 * version answering reloads the page (its web UI came with the update); the old one means the
 * update didn't take, and the server's status says why.
 */
const awaitRestart = () => {
  const target = useServerUpdate.getState().status?.server.install.version;
  useServerUpdate.setState({ restarting: true });
  const poll = () => {
    if (!users) return;
    void getJson<{ server: { version: string | null } }>('/api/updates/apps').then(
      (apps) => {
        if (apps.server.version && apps.server.version === target) {
          window.location.reload();
          return;
        }
        // Answering on the old version: the installer hasn't stopped it yet (still installing),
        // or the server came back without the update (its status says why).
        void pull().then(
          (status) => {
            if (status.server.install.state === 'installing') {
              window.setTimeout(poll, 2000);
              return;
            }
            useServerUpdate.setState({ restarting: false, restartFailed: status.server.last?.ok === false || status.server.install.state === 'failed' });
            connect();
          },
          () => { window.setTimeout(poll, 2000); },
        );
      },
      () => { window.setTimeout(poll, 2000); },
    );
  };
  window.setTimeout(poll, 2000);
};

const connect = () => {
  source?.close();
  source = new EventSource('/api/updates/stream');
  source.onmessage = (event) => {
    try {
      const status = JSON.parse(event.data) as IUpdatesStatus;
      useServerUpdate.setState((s) => ({ status, restartFailed: s.restartFailed && status.server.install.state === 'idle' }));
    } catch { /* ignore */ }
  };
  source.onerror = () => {
    source?.close();
    source = null;
    if (!users) return;
    if (useServerUpdate.getState().status?.server.install.state === 'installing') {
      awaitRestart();
      return;
    }
    window.clearTimeout(retry);
    retry = window.setTimeout(() => { void pull().catch(() => undefined); connect(); }, 5000);
  };
};

/** Keeps useServerUpdate live. One connection however many parts of the page use it. */
export const useServerUpdateFeed = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled) return;
    users += 1;
    if (users === 1) connect();
    return () => {
      users -= 1;
      if (users) return;
      window.clearTimeout(retry);
      source?.close();
      source = null;
    };
  }, [enabled]);
};
