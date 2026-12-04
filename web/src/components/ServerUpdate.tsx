import { useState } from 'react';
import { Link } from 'react-router-dom';
import { postJson } from '../api';
import { bytesLabel, speedLabel } from '../lib/format';
import { IUpdatesStatus, useServerUpdate } from '../store/server-update';
import type { INavTask } from './DownloadTasks';

export const UPDATE_COLOR = '#7CC4F2';
const FAIL_COLOR = '#FF6369';

/** Acts on the update; the answer is the new status (the live feed sends it too). */
export const updateAct = async (path: string, body?: unknown) => {
  const status = await postJson<IUpdatesStatus>(path, body);
  useServerUpdate.setState({ status, restartFailed: false });
  return status;
};

/** What the navbar status shows for the server's update (null: nothing to show). */
export const useServerUpdateTask = (): INavTask | null => {
  const status = useServerUpdate((s) => s.status);
  const restarting = useServerUpdate((s) => s.restarting);
  const restartFailed = useServerUpdate((s) => s.restartFailed);
  const server = status?.server;
  if (!server) return null;
  const install = server.install;
  if (restarting || install.state === 'installing') return { key: 'update', label: 'Updating Kage', color: UPDATE_COLOR, ratio: 1, sub: 'restarting' };
  if (install.state === 'downloading') {
    const ratio = install.total ? Math.min(1, (install.done ?? 0) / install.total) : 0;
    return { key: 'update', label: 'Downloading update', color: UPDATE_COLOR, ratio };
  }
  if (install.state === 'waiting') return { key: 'update', label: 'Update ready', color: UPDATE_COLOR, ratio: 1, sub: install.version };
  if (install.state === 'failed' || restartFailed) return { key: 'update', label: 'Update failed', color: FAIL_COLOR, ratio: 1, sub: install.version ?? server.last?.to };
  if (server.available && server.latest) return { key: 'update', label: 'Update available', color: UPDATE_COLOR, ratio: 1, sub: server.latest.version };
  return null;
};

type StepState = 'done' | 'active' | 'todo' | 'failed';

const Dot = ({ state }: { state: StepState }) => {
  if (state === 'done') return <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-success text-[10px] font-bold text-bg">✓</span>;
  if (state === 'failed') return <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-bg" style={{ background: FAIL_COLOR }}>!</span>;
  if (state === 'active') {
    return (
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2" style={{ borderColor: UPDATE_COLOR }}>
        <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: UPDATE_COLOR }} />
      </span>
    );
  }
  return <span className="h-[18px] w-[18px] shrink-0 rounded-full border-2 border-[#3A3A42]" />;
};

/**
 * The update as steps: download → verify → wait for a quiet moment → install → back online. The
 * installer does the unpacking and replacing itself, with this server stopped, so "install" is one
 * step the page follows by waiting for the new version to answer.
 */
export const ServerUpdateSteps = ({ status, restarting, restartFailed }: { status: IUpdatesStatus; restarting: boolean; restartFailed: boolean }) => {
  const install = status.server.install;
  const state = install.state;
  const failedAt = state === 'failed' ? (install.failedStep ?? 'download') : restartFailed ? 'install' : null;
  const order = ['download', 'verify', 'wait', 'install', 'online'] as const;
  const activeIdx = restarting || state === 'installing' ? 3 : state === 'waiting' ? 2 : state === 'downloading' ? 0 : -1;
  const stepState = (i: number): StepState => {
    if (failedAt) {
      const f = order.indexOf(failedAt);
      return i < f ? 'done' : i === f ? 'failed' : 'todo';
    }
    if (activeIdx < 0) return 'todo';
    return i < activeIdx ? 'done' : i === activeIdx ? 'active' : 'todo';
  };
  const pct = install.total ? Math.min(100, ((install.done ?? 0) / install.total) * 100) : 0;
  const rows: Array<{ title: string; detail?: string; extra?: JSX.Element | null }> = [
    {
      title: 'Download',
      detail: state === 'downloading'
        ? [install.total ? `${bytesLabel(install.done ?? 0)} of ${bytesLabel(install.total)}` : '', install.bytesPerSecond ? speedLabel(install.bytesPerSecond) : ''].filter(Boolean).join(' · ')
        : undefined,
      extra: state === 'downloading' ? (
        <div className="mt-1.5 h-1 overflow-hidden rounded-sm bg-white/10">
          <div className="h-full" style={{ width: `${pct.toFixed(1)}%`, background: UPDATE_COLOR, transition: 'width .4s linear' }} />
        </div>
      ) : null,
    },
    { title: 'Verify', detail: stepState(1) === 'done' ? (install.verified === false ? 'No checksum in this release' : 'Checksum matches the release') : undefined },
    {
      title: install.auto ? 'Wait for the update window' : 'Wait for a quiet moment',
      detail: state === 'waiting' ? (install.reasons?.length ? install.reasons.join(' · ') : install.message) : install.auto ? `Installs between ${status.window ?? 'the task window'}, when nothing is playing` : 'Nothing playing, recording or being moved',
    },
    { title: 'Install and restart', detail: restarting ? 'The server is restarting; this page reloads when it’s back' : stepState(3) === 'active' ? 'Running the installer' : undefined },
    { title: 'Back online', detail: undefined },
  ];
  return (
    <ol className="flex flex-col gap-2.5">
      {rows.map((row, i) => {
        const s = stepState(i);
        return (
          <li key={row.title} className="flex gap-3">
            <Dot state={s} />
            <div className="min-w-0 flex-1">
              <div className={`text-[13px] ${s === 'todo' ? 'text-text-3' : 'text-text-1'}`}>{row.title}</div>
              {row.detail ? <div className="text-xs text-text-3">{row.detail}</div> : null}
              {row.extra}
            </div>
          </li>
        );
      })}
    </ol>
  );
};

const btn = 'flex h-[34px] items-center whitespace-nowrap rounded-lg px-3 text-[13px] font-medium disabled:opacity-50';
export const primaryBtn = `${btn} bg-accent text-accent-on hover:bg-accent-hover`;
export const secondaryBtn = `${btn} bg-surface-3 text-text-1 hover:bg-[#3A3A42]`;

/** Install / Install now / Cancel / Try again, for the state the update is in. */
export const ServerUpdateActions = ({ status, restartFailed, onError }: { status: IUpdatesStatus; restartFailed: boolean; onError?: (message: string) => void }) => {
  const [busy, setBusy] = useState(false);
  const install = status.server.install;
  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await updateAct(path, body);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'That didn’t work');
    } finally {
      setBusy(false);
    }
  };
  if (install.state === 'installing') return null;
  if (install.state === 'downloading') return <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void act('/api/updates/server/cancel')}>Cancel</button>;
  if (install.state === 'waiting') {
    return (
      <>
        <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void act('/api/updates/server/cancel')}>{install.auto ? 'Skip this version' : 'Cancel'}</button>
        <button type="button" className={primaryBtn} disabled={busy} onClick={() => void act('/api/updates/server/install', { now: true })}>Install now</button>
      </>
    );
  }
  if (status.server.available && status.server.kind === 'installer') {
    return (
      <>
        {install.state === 'failed' ? <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void act('/api/updates/server/cancel')}>Dismiss</button> : null}
        <button type="button" className={primaryBtn} disabled={busy} onClick={() => void act('/api/updates/server/install')}>
          {install.state === 'failed' || restartFailed ? 'Try again' : 'Install update'}
        </button>
      </>
    );
  }
  return null;
};

/** The navbar status popover's part for the server's update. */
export const ServerUpdatePanel = ({ onNavigate }: { onNavigate: () => void }) => {
  const status = useServerUpdate((s) => s.status);
  const restarting = useServerUpdate((s) => s.restarting);
  const restartFailed = useServerUpdate((s) => s.restartFailed);
  const [error, setError] = useState('');
  if (!status) return null;
  const server = status.server;
  const install = server.install;
  const version = install.version ?? server.latest?.version ?? '';
  const failure = install.state === 'failed' ? install.message : restartFailed ? server.last?.message : null;
  const idle = install.state === 'idle' && !restarting && !restartFailed;
  return (
    <>
      <div className="flex flex-col gap-3 px-4 pb-3.5 pt-4">
        <div className="flex items-baseline gap-2.5">
          <span className="text-[15px] font-semibold text-text-1">Kage Server {version}</span>
          <span className="ml-auto font-mono text-xs text-text-3">now {server.version ?? '?'}</span>
        </div>
        {idle ? (
          <span className="text-[13px] text-text-2">
            {status.settings.auto ? 'Automatic updates skipped this version.' : 'A newer Kage Server is out.'} It installs when nothing is playing, and the server restarts.
          </span>
        ) : (
          <ServerUpdateSteps status={status} restarting={restarting} restartFailed={restartFailed} />
        )}
        {failure ? <span className="text-xs" style={{ color: FAIL_COLOR }}>{failure}</span> : null}
        {error ? <span className="text-xs" style={{ color: FAIL_COLOR }}>{error}</span> : null}
        {server.notes.length ? (
          <div className="flex flex-col gap-1 rounded-lg bg-surface-1 px-3 py-2.5">
            <span className="font-mono text-[10px] tracking-[0.08em] text-text-3">WHAT’S NEW</span>
            {server.notes.slice(0, 4).map((n) => <span key={n.id} className="truncate text-[13px] text-text-1">{n.title}</span>)}
            {server.notes.length > 4 ? <span className="text-xs text-text-3">and {server.notes.length - 4} more</span> : null}
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-2.5">
        <Link
          to="/settings#server"
          className="flex h-[34px] items-center whitespace-nowrap rounded-md px-2.5 text-[13px] text-text-2 hover:bg-surface-3 hover:text-text-1"
          onClick={onNavigate}
        >
          Update settings
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <ServerUpdateActions status={status} restartFailed={restartFailed} onError={setError} />
        </div>
      </div>
    </>
  );
};
