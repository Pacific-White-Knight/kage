import { useState } from 'react';
import { putJson } from '../api';
import { useAuth } from '../store/auth';
import { IUpdatesStatus, useServerUpdate, useServerUpdateFeed } from '../store/server-update';
import { NotesList, ReleaseNotesHistory } from './ReleaseNotes';
import { secondaryBtn, ServerUpdateActions, ServerUpdateSteps, updateAct } from './ServerUpdate';
import { Toggle } from './Toggle';

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

const ago = (at: number) => {
  const min = Math.round((Date.now() - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
};

/** A finished update stays mentioned this long. */
const LAST_SHOWN_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Settings > Server: this server's version against the newest release, and its update as a job
 * (also in the navbar status). Kage Server installs on Windows update themselves, by themselves in
 * the task window or when asked, waiting until nothing is playing or recording. The apps' newest
 * versions are listed too: they update from this server.
 */
export const UpdatesCard = () => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  useServerUpdateFeed(admin);
  const status = useServerUpdate((s) => s.status);
  const restarting = useServerUpdate((s) => s.restarting);
  const restartFailed = useServerUpdate((s) => s.restartFailed);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [history, setHistory] = useState(false);

  const check = async () => {
    setChecking(true);
    try {
      await updateAct('/api/updates/check');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t check');
    } finally {
      setChecking(false);
    }
  };

  const autoSet = async (auto: boolean) => {
    try {
      useServerUpdate.setState({ status: await putJson<IUpdatesStatus>('/api/updates/settings', { auto }) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save');
    }
  };

  const server = status?.server;
  const install = server?.install;
  const latest = server?.latest;
  const inProgress = Boolean(install && install.state !== 'idle') || restarting || restartFailed;
  const last = server?.last && Date.now() - server.last.at < LAST_SHOWN_MS ? server.last : null;

  let line = '';
  if (!server) line = error || 'Loading…';
  else if (server.kind !== 'installer') {
    line = server.kind === 'docker'
      ? `Runs in Docker: pull the new image and recreate the container to update.${latest ? ` Newest release: ${latest.version}.` : ''}`
      : `Runs from the source (development or npm run server:deploy): update it with git and a deploy, not from here.${latest ? ` Newest release: ${latest.version}.` : ''}`;
  } else if (!inProgress && server.available && latest) {
    line = `Kage Server ${latest.version} is available${latest.size ? ` (${mb(latest.size)})` : ''}. It installs when nothing is playing or recording, and the server restarts.`;
  } else if (!inProgress) line = latest ? 'Up to date.' : 'No release information yet.';

  return (
    <div className="mb-5 rounded-xl border border-line bg-surface-1">
      <div className="flex items-start gap-6 p-5">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium">
            Kage Server {server?.version ?? ''}
            {server?.commit ? <span className="ml-2 font-mono text-xs text-text-3">{server.commit}</span> : null}
          </div>
          {line ? <div className="mt-1 text-[13px] text-text-2">{line}</div> : null}
          {last && !inProgress ? (
            <div className={`mt-1 text-[13px] ${last.ok ? 'text-text-3' : 'text-danger'}`}>
              {last.ok ? `Updated${last.from ? ` from ${last.from}` : ''} ${ago(last.at)}.` : `${last.message ?? `The update to ${last.to} failed`} (${ago(last.at)}).`}
            </div>
          ) : null}
          {status?.error ? <div className="mt-1 text-[13px] text-danger">{status.error}</div> : null}
          {error && status ? <div className="mt-1 text-[13px] text-danger">{error}</div> : null}
          {status?.checkedAt ? <div className="mt-1 text-xs text-text-3">Checked {ago(status.checkedAt)}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {status ? <ServerUpdateActions status={status} restartFailed={restartFailed} onError={setError} /> : null}
          {!inProgress && !(server?.available && server.kind === 'installer') ? (
            <button type="button" className={secondaryBtn} disabled={checking || status?.checking} onClick={() => void check()}>
              {checking || status?.checking ? 'Checking…' : 'Check now'}
            </button>
          ) : null}
        </div>
      </div>

      {status && inProgress ? (
        <div className="border-t border-line px-5 py-4">
          <div className="mb-3 text-[13px] font-medium">Updating to Kage Server {install?.version ?? latest?.version}</div>
          <ServerUpdateSteps status={status} restarting={restarting} restartFailed={restartFailed} />
          {install?.state === 'failed' ? <div className="mt-3 text-[13px] text-danger">{install.message}</div> : null}
          {restartFailed && server?.last?.message ? <div className="mt-3 text-[13px] text-danger">{server.last.message}</div> : null}
          {(install?.state === 'failed' || restartFailed) && server?.last?.logTail ? (
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-bg p-3 font-mono text-[11px] text-text-3">{server.last.logTail}</pre>
          ) : null}
        </div>
      ) : null}

      {server?.notes.length ? (
        <div className="border-t border-line px-5 py-4">
          <div className="mb-3 font-mono text-[11px] tracking-[0.08em] text-text-3">WHAT’S NEW IN {latest?.version}</div>
          <NotesList notes={server.notes} />
        </div>
      ) : null}

      {server?.kind === 'installer' ? (
        <div className="flex items-center gap-4 border-t border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm">Install updates automatically</div>
            <div className="text-[13px] text-text-3">
              Downloads a new version when it’s out and installs it between {status?.window ?? 'the task window’s hours'} (Settings → Tasks), when nothing is playing or recording.
            </div>
          </div>
          <Toggle on={Boolean(status?.settings.auto)} onToggle={() => void autoSet(!status?.settings.auto)} title="Install updates automatically" />
        </div>
      ) : null}

      <div className="flex items-center border-t border-line px-5 py-3">
        <button type="button" className="text-[13px] text-accent hover:underline" onClick={() => setHistory(true)}>Release notes</button>
      </div>

      {status?.apps.length ? (
        <div className="border-t border-line px-5 py-4">
          <div className="mb-2 text-[13px] text-text-3">The apps update from this server. Newest versions, to install on another device:</div>
          <div className="flex flex-col gap-1.5">
            {status.apps.map((a) => (
              <div key={a.app} className="flex items-center gap-3 text-sm">
                <span className="min-w-[180px]">{a.name}</span>
                <span className="font-mono text-xs text-text-3">{a.version}</span>
                {a.ready === false ? (
                  <span className="ml-auto text-[13px] text-text-3">Fetching from the release…</span>
                ) : (
                  <a className="ml-auto text-[13px] text-accent hover:underline" href={a.url} download>
                    Download{a.size ? ` (${mb(a.size)})` : ''}
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {history ? <ReleaseNotesHistory onClose={() => setHistory(false)} /> : null}
    </div>
  );
};
