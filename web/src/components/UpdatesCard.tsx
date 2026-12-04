import { useCallback, useEffect, useState } from 'react';
import { getJson, postJson } from '../api';

/** GET /api/updates (server/src/updates/updates.service.ts). */
interface IUpdatesStatus {
  checkedAt: number | null;
  error: string | null;
  server: {
    kind: 'installer' | 'docker' | 'source';
    version: string | null;
    commit: string | null;
    latest: { version: string; commit: string | null; size: number | null } | null;
    available: boolean;
    install: { state: 'idle' | 'downloading' | 'waiting' | 'installing' | 'failed'; version?: string; done?: number; total?: number; message?: string };
  };
  apps: Array<{ app: string; name: string; version: string; size: number | null; url: string }>;
}

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

const ago = (at: number) => {
  const min = Math.round((Date.now() - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
};

const btn = 'flex h-10 items-center whitespace-nowrap rounded-lg px-4 text-sm font-medium disabled:opacity-50';
const primary = `${btn} bg-accent text-accent-on hover:bg-accent-hover`;
const secondary = `${btn} bg-surface-2 hover:bg-surface-3`;

/**
 * Settings > Server: this server's version against the newest release, and installing it (Kage
 * Server installs on Windows update themselves, waiting until nothing is playing or recording).
 * The apps' newest versions are listed too: they update from this server.
 */
export const UpdatesCard = () => {
  const [status, setStatus] = useState<IUpdatesStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Installing: the server is restarting; set when it stops answering. */
  const [restarting, setRestarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await getJson<IUpdatesStatus>('/api/updates'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load updates");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const state = status?.server.install.state ?? 'idle';
  const target = status?.server.install.version;

  // Follow a download / wait / install as it goes; once the new server answers, reload the page.
  useEffect(() => {
    if (state !== 'downloading' && state !== 'waiting' && state !== 'installing') return undefined;
    const timer = window.setInterval(() => {
      if (state === 'installing') {
        void getJson<{ server: { version: string | null } }>('/api/updates/apps').then(
          (apps) => { if (apps.server.version === target) window.location.reload(); },
          () => setRestarting(true),
        );
      } else void load();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [state, target, load]);

  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      setStatus(await postJson<IUpdatesStatus>(path, body));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn\'t work');
    } finally {
      setBusy(false);
    }
  };

  const server = status?.server;
  const install = server?.install;
  const latest = server?.latest;

  let line: string;
  let actions: JSX.Element | null = null;
  if (!server) line = error || 'Loading…';
  else if (install?.state === 'downloading') {
    const pct = install.total ? Math.round(((install.done ?? 0) / install.total) * 100) : null;
    line = `Downloading Kage Server ${install.version}${pct !== null ? ` · ${pct}%` : ''}`;
    actions = <button type="button" className={secondary} disabled={busy} onClick={() => void act('/api/updates/server/cancel')}>Cancel</button>;
  } else if (install?.state === 'waiting') {
    line = `Ready to install ${install.version} when it's quiet: ${install.message ?? ''}`;
    actions = (
      <>
        <button type="button" className={primary} disabled={busy} onClick={() => void act('/api/updates/server/install', { now: true })}>Install now</button>
        <button type="button" className={secondary} disabled={busy} onClick={() => void act('/api/updates/server/cancel')}>Cancel</button>
      </>
    );
  } else if (install?.state === 'installing') {
    line = restarting
      ? `Installing Kage Server ${install.version}. The server is restarting; this page reloads when it's back.`
      : `Installing Kage Server ${install.version}…`;
  } else if (server.kind !== 'installer') {
    line = server.kind === 'docker'
      ? `Runs in Docker: pull the new image and recreate the container to update.${latest ? ` Newest release: ${latest.version}.` : ''}`
      : `Runs from source: update it with git and npm run server:deploy.${latest ? ` Newest release: ${latest.version}.` : ''}`;
  } else if (server.available && latest) {
    line = `Kage Server ${latest.version} is available${latest.size ? ` (${mb(latest.size)})` : ''}. It installs when nothing is playing or recording, and the server restarts.`;
    actions = <button type="button" className={primary} disabled={busy} onClick={() => void act('/api/updates/server/install')}>Install update</button>;
  } else line = latest ? 'Up to date.' : 'No release information yet.';

  return (
    <div className="mb-5 rounded-xl border border-line bg-surface-1">
      <div className="flex items-start gap-6 p-5">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium">
            Kage Server {server?.version ?? ''}
            {server?.commit ? <span className="ml-2 font-mono text-xs text-text-3">{server.commit}</span> : null}
          </div>
          <div className="mt-1 text-[13px] text-text-2">{line}</div>
          {install?.state === 'failed' ? <div className="mt-1 text-[13px] text-danger">{install.message}</div> : null}
          {install?.state === 'downloading' && install.total ? (
            <div className="mt-3 h-1.5 max-w-[420px] overflow-hidden rounded-full bg-surface-3">
              <div className="h-full bg-accent" style={{ width: `${Math.min(100, ((install.done ?? 0) / install.total) * 100)}%` }} />
            </div>
          ) : null}
          {status?.error ? <div className="mt-1 text-[13px] text-danger">{status.error}</div> : null}
          {error && status ? <div className="mt-1 text-[13px] text-danger">{error}</div> : null}
          {status?.checkedAt ? <div className="mt-1 text-xs text-text-3">Checked {ago(status.checkedAt)}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {!actions && state !== 'installing' ? (
            <button type="button" className={secondary} disabled={busy} onClick={() => void act('/api/updates/check')}>
              {busy ? 'Checking…' : 'Check now'}
            </button>
          ) : null}
        </div>
      </div>
      {status?.apps.length ? (
        <div className="border-t border-line px-5 py-4">
          <div className="mb-2 text-[13px] text-text-3">The apps update from this server. Newest versions, to install on another device:</div>
          <div className="flex flex-col gap-1.5">
            {status.apps.map((a) => (
              <div key={a.app} className="flex items-center gap-3 text-sm">
                <span className="min-w-[180px]">{a.name}</span>
                <span className="font-mono text-xs text-text-3">{a.version}</span>
                <a className="ml-auto text-[13px] text-accent hover:underline" href={a.url} download>
                  Download{a.size ? ` (${mb(a.size)})` : ''}
                </a>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
