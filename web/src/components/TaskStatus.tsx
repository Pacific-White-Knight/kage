import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getJson, postJson } from '../api';
import { useAuth } from '../store/auth';
import { useDownloadsFeed } from '../store/downloads';
import { useMusicDownloadsFeed } from '../store/music-downloads';
import { ILibraryRoot, IScanProgress, LibraryKind } from '../types';
import { useServerUpdateFeed } from '../store/server-update';
import { DownloadTasks, INavTask, useDownloadTasks } from './DownloadTasks';
import { ServerUpdatePanel, useServerUpdateTask } from './ServerUpdate';

const RING = 50.27;
const SCAN_STAGES = new Set(['starting', 'scanning', 'probing', 'matching', 'covers', 'done', 'stopped', 'error']);

const kindWords = (kind?: LibraryKind | null) => {
  if (kind === 'tv') return { scanning: 'TV', done: 'TV' };
  if (kind === 'music') return { scanning: 'Music', done: 'Music' };
  if (kind === 'movie') return { scanning: 'Movies', done: 'Movies' };
  if (kind === 'mixed') return { scanning: 'Mixed', done: 'Mixed' };
  if (kind === 'audio') return { scanning: 'Audio', done: 'Audio' };
  return { scanning: 'libraries', done: 'Library' };
};

const isScanJob = (progress: IScanProgress | null) => {
  if (!progress) return false;
  if (progress.stage === 'task' || progress.stage === 'idle') return false;
  return SCAN_STAGES.has(progress.stage) || progress.running || Boolean(progress.cancelled);
};

const parseCheck = (message: string, folder: string) => {
  const scanning = /^Scanning\s+(.+)$/.exec(message);
  if (scanning) return { file: '', folder: scanning[1] };
  const matching = /^Matching\s+(.+)$/.exec(message);
  if (matching) return { file: matching[1], folder };
  const adding = /^Adding\s+(.+)$/.exec(message);
  if (adding) return { file: adding[1], folder };
  return { file: message, folder };
};

const etaText = (running: boolean, done: boolean, current: number, total: number, startedAt: number | null, now: number) => {
  if (!running) return done ? 'finished just now' : 'stopped by you';
  if (!startedAt || current <= 0 || total <= current) return '';
  const elapsed = now - startedAt;
  if (elapsed < 1500) return '';
  const minutes = Math.max(1, Math.ceil(((total - current) / current) * elapsed / 60000));
  if (minutes <= 1) return 'under a minute left';
  return `about ${minutes} min left`;
};

const itemSum = (roots: ILibraryRoot[]) => roots.reduce((sum, root) => sum + (root.itemCount || 0), 0);
const unmatchedSum = (roots: ILibraryRoot[]) => roots.reduce((sum, root) => sum + (root.unmatchedCount || 0), 0);

/** Navbar pill for the work running on the server: library scans, downloads, extractions, moves. */
export const TaskStatus = () => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  useDownloadsFeed(admin);
  useMusicDownloadsFeed(admin);
  useServerUpdateFeed(admin);
  const { tasks: downloadTasks } = useDownloadTasks();
  const updateTask = useServerUpdateTask();
  const [progress, setProgress] = useState<IScanProgress | null>(null);
  const [roots, setRoots] = useState<ILibraryRoot[]>([]);
  const [dismissed, setDismissed] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [now, setNow] = useState(0);
  const [stopping, setStopping] = useState(false);
  const seen = useRef(false);
  const wasRunning = useRef(false);
  const startedAt = useRef<number | null>(null);
  const startItems = useRef<number | null>(null);
  const seenRoots = useRef<Set<string>>(new Set());
  const leaveT = useRef(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  const loadRoots = useCallback(() => {
    if (!admin) return;
    void getJson<ILibraryRoot[]>('/api/library/roots').then(setRoots).catch(() => undefined);
  }, [admin]);

  useEffect(() => {
    const source = new EventSource('/api/library/scan/progress');
    source.onmessage = (event) => {
      try { setProgress(JSON.parse(event.data) as IScanProgress); } catch { /* ignore */ }
    };
    return () => source.close();
  }, []);

  useEffect(() => {
    if (!progress || !isScanJob(progress)) return;
    if (progress.running) {
      if (!wasRunning.current) {
        startedAt.current = Date.now();
        startItems.current = null;
        seenRoots.current = new Set();
        loadRoots();
      }
      if (progress.rootId) seenRoots.current.add(progress.rootId);
      wasRunning.current = true;
      seen.current = true;
      setDismissed(false);
      return;
    }
    if (wasRunning.current) {
      wasRunning.current = false;
      loadRoots();
    }
  }, [progress, loadRoots]);

  useEffect(() => {
    if (!progress?.running || startItems.current !== null) return;
    if (!admin) {
      startItems.current = 0;
      return;
    }
    if (roots.length) startItems.current = itemSum(roots);
  }, [progress?.running, roots, admin]);

  useEffect(() => {
    if (!progress?.running || dismissed) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
      loadRoots();
    }, 4000);
    return () => window.clearInterval(id);
  }, [progress?.running, dismissed, loadRoots]);

  useEffect(() => {
    if (!progress?.running || dismissed) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [progress?.running, dismissed]);

  useEffect(() => {
    if (!pinned) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPinned(false);
      setHovered(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return;
      setPinned(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, [pinned]);

  const running = Boolean(progress?.running);
  const done = !running && progress?.stage === 'done';
  const scanVisible = Boolean(progress && isScanJob(progress) && seen.current && !dismissed);
  const open = hovered || pinned;
  const root = roots.find((row) => row.id === progress?.rootId);
  const seenKinds = [...seenRoots.current]
    .map((id) => roots.find((row) => row.id === id)?.kind)
    .filter((kind): kind is LibraryKind => Boolean(kind));
  const uniqueKinds = [...new Set(seenKinds)];
  const scopedKind = uniqueKinds.length === 1 ? uniqueKinds[0] : (root?.kind ?? (roots.length === 1 ? roots[0].kind : null));
  const words = kindWords(scopedKind);
  const ratio = progress && progress.total > 0 ? Math.min(1, progress.current / progress.total) : 0;
  const pct = Math.floor(ratio * 100);
  const current = progress?.current || 0;
  const total = progress?.total || 0;
  const newTitles = startItems.current === null ? 0 : Math.max(0, itemSum(roots) - startItems.current);
  const unmatched = unmatchedSum(roots);
  const check = parseCheck(progress?.message || '', root?.path || '');
  const scanTask: INavTask[] = scanVisible && running ? [{ key: 'scan', label: 'Scanning', color: '#E8BC5A', ratio }] : [];
  const active = [...(updateTask ? [updateTask] : []), ...scanTask, ...downloadTasks];
  const lead = active[0];
  const pillLabel = lead ? lead.label : done ? 'Scan complete' : 'Scan stopped';
  const pillSub = lead
    ? lead.sub ?? `${Math.floor(lead.ratio * 100)}%`
    : done
      ? `${newTitles} new`
      : `${current.toLocaleString()} of ${total.toLocaleString()}`;
  const title = running
    ? progress?.stage === 'covers'
      ? 'Fetching album covers'
      : `${progress?.stage === 'matching' ? 'Matching' : 'Scanning'} ${words.scanning}`
    : done
      ? `${words.done} scan complete`
      : `${words.done} scan stopped`;
  const barColor = done ? '#3DD68C' : '#E8BC5A';
  const linkTo = unmatched && !running ? '/settings#unmatched' : '/settings';
  const linkLabel = unmatched && !running ? `Review ${unmatched} unmatched` : 'Open library settings';

  const enter = () => {
    window.clearTimeout(leaveT.current);
    setHovered(true);
  };
  const leave = () => {
    leaveT.current = window.setTimeout(() => setHovered(false), 200);
  };
  const stop = async () => {
    if (stopping) return;
    setStopping(true);
    try { await postJson('/api/library/scan/cancel'); } catch { /* ignore */ }
    setStopping(false);
  };
  const dismiss = () => {
    setDismissed(true);
    setPinned(false);
    setHovered(false);
    seen.current = false;
  };

  if (!scanVisible && !downloadTasks.length && !updateTask) return null;

  return (
    <div
      ref={wrapRef}
      className="mn-no-drag relative shrink-0"
      onMouseEnter={enter}
      onMouseLeave={leave}
    >
      <button
        type="button"
        className="flex h-9 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border px-3 pl-2.5"
        style={{
          borderColor: open ? '#4A4943' : '#2E2E36',
          background: open ? '#1C1C21' : 'transparent',
        }}
        aria-expanded={open}
        aria-label={pillLabel}
        onClick={() => setPinned((value) => !value)}
      >
        {lead ? (
          <svg width="18" height="18" viewBox="0 0 20 20" className="-rotate-90 shrink-0" aria-hidden="true">
            <circle cx="10" cy="10" r="8" fill="none" stroke="#ffffff26" strokeWidth="2.5" />
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              stroke={lead.color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={RING}
              strokeDashoffset={RING * (1 - lead.ratio)}
              style={{ transition: 'stroke-dashoffset .4s linear' }}
            />
          </svg>
        ) : done ? (
          <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-success text-[11px] font-bold text-bg">✓</span>
        ) : (
          <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 border-accent">
            <span className="h-1.5 w-1.5 rounded-[1px] bg-accent" />
          </span>
        )}
        <span className="text-[13px] font-medium text-text-1">{pillLabel}</span>
        <span className="font-mono text-xs" style={{ color: lead ? lead.color : '#85837D' }}>{pillSub}</span>
        {active.length > 1 ? <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-text-2">+{active.length - 1}</span> : null}
      </button>

      {open ? (
        <div className="absolute right-0 top-9 z-[41] pt-2.5">
          <div className="max-h-[calc(100vh-96px)] w-[360px] overflow-y-auto rounded-xl border border-line bg-surface-2 shadow-[0_20px_50px_#000000b3]">
            {updateTask ? (
              <div className={scanVisible || downloadTasks.length ? 'border-b border-line' : ''}>
                <ServerUpdatePanel onNavigate={() => { setPinned(false); setHovered(false); }} />
              </div>
            ) : null}
            {scanVisible ? (
              <>
                <div className="flex flex-col gap-3 px-4 pb-3.5 pt-4">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-[15px] font-semibold text-text-1">{title}</span>
                    <span className="ml-auto font-mono text-xs" style={{ color: barColor }}>{pct}%</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-sm bg-white/10">
                    <div className="h-full" style={{ width: `${(ratio * 100).toFixed(1)}%`, background: barColor, transition: 'width .4s linear' }} />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-text-3">
                    <span>{current.toLocaleString()} of {total.toLocaleString()} files</span>
                    <span>{etaText(running, done, current, total, startedAt.current, now)}</span>
                  </div>
                  {running ? (
                    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-surface-1 px-3 py-2.5">
                      <span className="font-mono text-[10px] tracking-[0.08em] text-text-3">CHECKING</span>
                      {check.file ? <span className="truncate font-mono text-xs text-[#D6D3CC]">{check.file}</span> : null}
                      {check.folder ? <span className="truncate font-mono text-[11px] text-text-3">{check.folder}</span> : null}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { n: String(newTitles), label: 'New titles', color: '#F2F0EB' },
                      { n: '0', label: 'Updated', color: '#F2F0EB' },
                      { n: String(unmatched), label: 'Unmatched', color: unmatched ? '#E8BC5A' : '#F2F0EB' },
                    ].map((stat) => (
                      <div key={stat.label} className="flex flex-col gap-0.5">
                        <span className="font-display text-xl font-bold" style={{ color: stat.color }}>{stat.n}</span>
                        <span className="text-xs text-text-3">{stat.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 border-t border-line px-3 py-2.5">
                  {admin ? (
                    <Link
                      to={linkTo}
                      className="flex h-[34px] items-center whitespace-nowrap rounded-md px-2.5 text-[13px] text-text-2 hover:bg-surface-3 hover:text-text-1"
                      onClick={() => { setPinned(false); setHovered(false); }}
                    >
                      {linkLabel}
                    </Link>
                  ) : <span />}
                  {running && admin ? (
                    <button
                      type="button"
                      className="ml-auto flex h-[34px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-line px-3 text-[13px] font-medium hover:border-[#E5484D] hover:bg-[#E5484D14] hover:text-[#E5484D]"
                      onClick={() => { void stop(); }}
                    >
                      <span className="h-2 w-2 rounded-[1px] bg-current" />
                      Stop scan
                    </button>
                  ) : null}
                  {!running ? (
                    <button
                      type="button"
                      className="ml-auto flex h-[34px] items-center rounded-lg px-3 text-[13px] font-medium text-text-2 hover:bg-surface-3 hover:text-text-1"
                      onClick={dismiss}
                    >
                      Dismiss
                    </button>
                  ) : null}
                </div>
              </>
            ) : null}
            {downloadTasks.length ? (
              <div className={scanVisible ? 'border-t border-line' : ''}>
                <DownloadTasks onNavigate={() => { setPinned(false); setHovered(false); }} />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};
