import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteJson, getJson, postJson } from '../api';
import { PageShell } from '../components/PageShell';
import { bytesLabel, etaLabel, relativeTimeLabel, speedLabel } from '../lib/format';
import {
  hostSupported,
  hostUrlsFromText,
  IDownloadIntake,
  IDownloadPackage,
  IDownloadPart,
  IDownloadProgress,
  IDownloadSnapshot,
} from '../types';

const SAMPLE = `Arrival (2016) 1080p BluRay DTS x264

Video: 1920x804 · Audio: English DTS 5.1 · Size: 9.8 GB

Download:
https://rapidgator.net/file/7c1e44a90b2d6f13/Arrival.2016.1080p.BluRay.part1.rar.html
https://rapidgator.net/file/1f0d93e27ab84c55/Arrival.2016.1080p.BluRay.part2.rar.html
https://rapidgator.net/file/a83bd2c6e9017f42/Arrival.2016.1080p.BluRay.part3.rar.html

Mirror: https://nitroflare.com/view/9F2C1A7B3D/Arrival.2016.1080p.BluRay.part1.rar
Password: www.scene-rls.net`;

const CHIP: Record<IDownloadPackage['status'], { label: string; bg: string; fg: string; spin?: boolean }> = {
  checking: { label: 'CHECKING', bg: '#26262D', fg: '#A8A6A0', spin: true },
  incomplete: { label: 'INCOMPLETE', bg: '#FF636922', fg: '#FF6369' },
  collected: { label: 'READY', bg: '#3DD68C22', fg: '#3DD68C' },
  queued: { label: 'QUEUED', bg: '#26262D', fg: '#A8A6A0' },
  downloading: { label: 'DOWNLOADING', bg: '#E8BC5A22', fg: '#E8BC5A' },
  extracting: { label: 'EXTRACTING', bg: '#8FB3E322', fg: '#8FB3E3', spin: true },
  extracted: { label: 'EXTRACTED', bg: '#3DD68C22', fg: '#3DD68C' },
  needs_password: { label: 'NEEDS PASSWORD', bg: '#E8BC5A22', fg: '#E8BC5A' },
  failed: { label: 'FAILED', bg: '#FF636922', fg: '#FF6369' },
};

const INTAKE_DOT: Record<IDownloadIntake['status'], string> = {
  copied: '#3DD68C',
  review: '#E8BC5A',
  moving: '#E8BC5A',
  unmatched: '#E8BC5A',
  skipped: '#4A4943',
  pending: '#A8A6A0',
  failed: '#FF6369',
};

type ToastKind = 'ok' | 'warn' | 'err';
type Toast = { text: string; kind: ToastKind };

const urlShort = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '');

const pkgBytes = (pkg: IDownloadPackage) => {
  const done = pkg.parts.reduce((sum, part) => sum + part.bytesDone, 0);
  const total = pkg.parts.reduce((sum, part) => sum + (part.bytesTotal || part.size || 0), 0);
  return { done, total, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
};

const countsLabel = (pkg: IDownloadPackage) => [
  pkg.onlineCount ? `${pkg.onlineCount} online` : null,
  pkg.offlineCount ? `${pkg.offlineCount} offline` : null,
  pkg.unsupportedCount ? `${pkg.unsupportedCount} unsupported` : null,
  pkg.uncheckedCount ? `${pkg.uncheckedCount} unchecked` : null,
  pkg.checkingCount ? `${pkg.checkingCount} checking` : null,
].filter(Boolean).join(', ');

const intakeNote = (row: IDownloadIntake) => {
  if (row.status === 'copied') return 'Moved into the movies folder · library scan queued';
  if (row.status === 'moving') {
    const pct = Math.round(row.filePercent || 0);
    return pct > 0 ? `Copying into the movies folder · ${pct}%` : 'Starting the move…';
  }
  if (row.status === 'review') return 'This is the Plex folder and file name. Move it if it looks right, or pick a different title.';
  if (row.status === 'unmatched') return row.error || 'No TMDB match · pick a title before moving';
  if (row.status === 'skipped') {
    if (row.error === 'Left in the download folder') return 'Left in the download folder';
    if (row.kind === 'music') return 'Music is recorded and skipped until music filing is added';
    return 'Episodes are recorded and skipped until TV filing is added';
  }
  if (row.status === 'failed') return row.error || 'Filing failed';
  return 'Waiting to file';
};

const Spin = ({ size = 9 }: { size?: number }) => (
  <span
    className="kg-spin inline-block shrink-0 rounded-full border-[1.5px] border-current border-r-transparent"
    style={{ width: size, height: size }}
  />
);

export const DownloadsPage = () => {
  const [packages, setPackages] = useState<IDownloadPackage[]>([]);
  const [progress, setProgress] = useState<IDownloadProgress | null>(null);
  const [intake, setIntake] = useState<IDownloadIntake[]>([]);
  const [text, setText] = useState('');
  const [archivePassword, setArchivePassword] = useState('');
  const [adding, setAdding] = useState(false);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Toast | null>(null);
  const prevStatus = useRef<Record<string, IDownloadPackage['status']>>({});
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const toastTimer = useRef<number>(0);
  const desktop = Boolean(window.mediaNinja);

  const flash = (text: string, kind: ToastKind = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ text, kind });
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    let source: EventSource | null = null;
    let retry = 0;
    let stopped = false;

    const applySnapshot = (data: IDownloadSnapshot | IDownloadProgress) => {
      const packages = 'packages' in data ? data.packages : [];
      const progress = 'progress' in data ? data.progress : data;
      setProgress(progress);
      if (progress.packages.length || packages.length) {
        setPackages(progress.packages.length ? progress.packages : packages);
      }
      const intake = 'intake' in data ? data.intake : progress.intake;
      if (intake) setIntake(intake);
    };

    const pull = () => {
      void getJson<IDownloadSnapshot>('/api/downloads').then(applySnapshot).catch(() => undefined);
    };

    const connect = () => {
      if (stopped) return;
      source?.close();
      source = new EventSource('/api/downloads/progress');
      source.onmessage = (event) => {
        try {
          applySnapshot(JSON.parse(event.data) as IDownloadProgress);
        } catch { /* ignore */ }
      };
      source.onerror = () => {
        source?.close();
        source = null;
        if (stopped) return;
        pull();
        retry = window.setTimeout(connect, 1000);
      };
    };

    pull();
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      source?.close();
    };
  }, []);

  useEffect(() => {
    for (const pkg of packages) {
      const prev = prevStatus.current[pkg.id];
      if (prev === 'checking' && pkg.status === 'collected') flash(`${pkg.name} · every link is online`);
      if (prev && prev !== 'extracted' && pkg.status === 'extracted') flash(`${pkg.name} extracted`);
      prevStatus.current[pkg.id] = pkg.status;
    }
  }, [packages]);

  const found = useMemo(() => hostUrlsFromText(text), [text]);
  const supported = found.filter((hit) => hostSupported(hit.hostId));
  const hasText = Boolean(text.trim());
  const pasteBorder = hasText && !found.length ? '#FF636966' : '#2E2E36';
  const foundColor = supported.length ? '#3DD68C' : '#FF6369';
  const foundLabel = found.length
    ? `${found.length} link${found.length === 1 ? '' : 's'} found · ${supported.length} Rapidgator${found.length - supported.length ? ` · ${found.length - supported.length} on a host without an adapter yet` : ''}`
    : 'No host links found yet';

  const add = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!found.length || adding) {
      if (hasText && !found.length) flash('No host links found in that text', 'err');
      return;
    }
    setAdding(true);
    try {
      const result = await postJson<{ created: boolean; partCount: number; package: IDownloadPackage }>('/api/downloads', {
        text,
        source: 'paste',
        archivePassword: archivePassword.trim() || undefined,
      });
      if (result.created) {
        setText('');
        setArchivePassword('');
        setOpenIds((prev) => ({ ...prev, [result.package.id]: true }));
        flash(`Added ${result.partCount} links · checking with the host`);
      } else {
        setOpenIds((prev) => ({ ...prev, [result.package.id]: true }));
        flash(`Already in the queue as ${result.package.name}`, 'warn');
        window.setTimeout(() => cardRefs.current[result.package.id]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not add links', 'err');
    } finally {
      setAdding(false);
    }
  };

  const overall = progress?.overall;
  const overallPct = overall?.percent || 0;
  const toastMark = toast?.kind === 'warn' ? '!' : toast?.kind === 'err' ? '✕' : '✓';
  const toastColor = toast?.kind === 'warn' ? '#E8BC5A' : toast?.kind === 'err' ? '#FF6369' : '#3DD68C';

  return (
    <PageShell>
      <div className="mb-7 flex flex-wrap items-end gap-4">
        <div className="mr-auto flex flex-col gap-2">
          <div className="flex items-baseline gap-3.5">
            <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">Downloads</h1>
            <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] tracking-[0.08em] text-text-3">ADMIN</span>
          </div>
          <p className="m-0 text-sm text-text-2">Links are checked with the host before anything downloads. Finished archives are extracted, and movies are filed into your library.</p>
        </div>
        <Link to="/settings#downloader" className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-surface-2 px-4 text-sm font-medium text-text-1 hover:bg-surface-3">
          Downloader settings
        </Link>
      </div>

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[1_1_640px] flex-col gap-4">
          <div className="flex flex-col gap-3.5 rounded-xl border border-line bg-surface-1 p-5">
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="text-[15px] font-semibold">Overall</span>
              <span className="font-mono text-[13px]">{bytesLabel(overall?.bytesDone || 0)} of {bytesLabel(overall?.bytesTotal || 0)}</span>
              <span className="font-mono text-[13px] text-text-3">{overallPct}%</span>
              <span className="ml-auto font-mono text-[13px] text-accent">{speedLabel(overall?.bytesPerSecond || 0)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-surface-3">
              <div className="h-full rounded bg-accent transition-[width] duration-[400ms] ease-linear" style={{ width: `${Math.min(100, Math.max(0, overallPct))}%` }} />
            </div>
            <div className="flex flex-wrap gap-x-7 gap-y-2 text-[13px] text-text-2">
              <span>Packages <span className="font-mono text-text-1">{overall?.activePackages || 0} / {overall?.packageLimit || 5}</span></span>
              <span>Chunks <span className="font-mono text-text-1">{overall?.activeChunks || 0} / {overall?.chunkLimit || 20}</span></span>
              <span>Waiting for a slot <span className="font-mono text-text-1">{overall?.waitingChunks || 0}</span></span>
              <span className="ml-auto font-mono text-text-3">{etaLabel(overall?.etaSeconds)}</span>
            </div>
          </div>

          {packages.map((pkg) => (
            <PackageCard
              key={pkg.id}
              pkg={pkg}
              open={openIds[pkg.id] ?? !['extracted', 'needs_password', 'failed'].includes(pkg.status)}
              password={passwords[pkg.id] || ''}
              onOpen={(value) => setOpenIds((prev) => ({ ...prev, [pkg.id]: value }))}
              onPassword={(value) => setPasswords((prev) => ({ ...prev, [pkg.id]: value }))}
              onToast={flash}
              cardRef={(node) => { cardRefs.current[pkg.id] = node; }}
            />
          ))}

          {packages.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line px-6 py-[72px] text-center">
              <span className="font-display text-[22px] font-medium">Nothing in the queue</span>
              <span className="text-sm text-text-3">Paste a post with host links, or copy one in the desktop app.</span>
            </div>
          ) : null}
        </div>

        <div className="flex w-full min-w-0 flex-[1_1_340px] flex-col gap-4 lg:sticky lg:top-24 lg:max-w-[440px]">
          <form className="flex flex-col gap-3 rounded-xl border border-line bg-surface-1 p-5" onSubmit={(event) => { void add(event); }}>
            <div className="flex items-baseline">
              <span className="text-[15px] font-semibold">Add links</span>
              <button type="button" className="ml-auto text-[13px] text-accent hover:text-accent-hover" onClick={() => setText(SAMPLE)}>Paste sample post</button>
            </div>
            <textarea
              rows={6}
              className="min-h-[132px] w-full resize-y rounded-lg bg-bg px-3 py-3 font-mono text-xs leading-[1.55] outline-none focus:border-accent"
              style={{ border: `1px solid ${pasteBorder}` }}
              placeholder="Paste a whole post or a list of links. Rapidgator links are picked out of the text; one paste becomes one package."
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {hasText ? <span className="text-xs" style={{ color: foundColor }}>{foundLabel}</span> : null}
            <input
              className="h-10 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] outline-none focus:border-accent"
              placeholder="Archive password (optional)"
              value={archivePassword}
              onChange={(event) => setArchivePassword(event.target.value)}
            />
            <button
              type="submit"
              disabled={!found.length || adding}
              className="flex h-[42px] items-center justify-center rounded-lg text-sm font-semibold disabled:cursor-not-allowed"
              style={{ background: found.length ? '#E8BC5A' : '#1C1C21', color: found.length ? '#1A1200' : '#4A4943' }}
            >
              {adding ? 'Adding…' : 'Add and check links'}
            </button>
            <div className="flex items-start gap-2 border-t border-surface-2 pt-3 text-xs text-text-3">
              <span className="mt-[7px] h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: desktop ? '#3DD68C' : '#4A4943' }} />
              <span className="pt-2 leading-[1.45]">
                {desktop
                  ? 'Clipboard watcher is on in the desktop app. Links you copy on this PC land here automatically.'
                  : 'Open the desktop app on this PC to grab copied links automatically.'}
              </span>
            </div>
          </form>

          <div className="rounded-xl border border-line bg-surface-1">
            <div className="flex items-baseline gap-2.5 border-b border-line px-5 pb-3 pt-4">
              <span className="text-[15px] font-semibold">Filed from downloads</span>
              <span className="font-mono text-[11px] text-text-3">{intake.length}</span>
            </div>
            {intake.length === 0 ? (
              <p className="px-5 py-4 text-[13px] text-text-3">Finished movies show up here so you can confirm the Plex name before they move into the library.</p>
            ) : intake.map((row, index) => (
              <IntakeRow key={row.id} row={row} first={index === 0} />
            ))}
          </div>
        </div>
      </div>

      {toast ? (
        <div className="fixed bottom-6 left-6 z-40 flex items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
          <span style={{ color: toastColor }}>{toastMark}</span>
          {toast.text}
        </div>
      ) : null}
    </PageShell>
  );
};

const PackageCard = ({
  pkg,
  open,
  password,
  onOpen,
  onPassword,
  onToast,
  cardRef,
}: {
  pkg: IDownloadPackage;
  open: boolean;
  password: string;
  onOpen: (open: boolean) => void;
  onPassword: (value: string) => void;
  onToast: (text: string, kind?: ToastKind) => void;
  cardRef: (node: HTMLElement | null) => void;
}) => {
  const [busy, setBusy] = useState('');
  const chip = CHIP[pkg.status];
  const { done, total, pct } = pkgBytes(pkg);
  const partial = done > 0 && done < total;
  const canStart = pkg.status === 'collected';
  const showStart = pkg.status === 'checking' || pkg.status === 'incomplete' || pkg.status === 'collected';
  const showCancel = pkg.status === 'queued' || pkg.status === 'downloading';
  const showRecheck = pkg.status === 'incomplete' || pkg.status === 'collected' || pkg.status === 'failed';
  const downloading = pkg.status === 'downloading';
  const runningChunks = pkg.parts.filter((part) => part.status === 'downloading').length;
  const hasBar = downloading || pkg.status === 'queued' || partial;
  const badCount = pkg.offlineCount + pkg.unsupportedCount;
  const border = pkg.status === 'needs_password' ? '#E8BC5A4d' : pkg.status === 'incomplete' ? '#FF636940' : '#2E2E36';
  const startTip = canStart
    ? 'Queue this package'
    : pkg.status === 'checking'
      ? 'Waiting for the link check'
      : 'Every link must be online before starting';
  const barLabel = `${bytesLabel(done)} of ${bytesLabel(total)} · ${pct}%${downloading ? ` · ${runningChunks} chunks running` : pkg.status === 'queued' ? ' · waiting for a package slot' : ' · paused'}`;
  const note = pkg.status === 'incomplete'
    ? 'Remove the bad links and press Recheck, or Recheck later if a file may be back.'
    : pkg.status === 'checking'
      ? 'Checking each link with the host. Start unlocks when every part is online.'
      : pkg.status === 'extracted'
        ? 'Finished. Files are in the download folder. Archives are extracted in place; movies are filed when a movies folder is set.'
        : '';

  const run = async (label: string, work: () => Promise<unknown>, ok?: string, kind?: ToastKind) => {
    setBusy(label);
    try {
      await work();
      if (ok) onToast(ok, kind);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update package', 'err');
    }
    setBusy('');
  };

  const tryPassword = () => {
    if (!password.trim()) return;
    void run('password', () => postJson(`/api/downloads/${pkg.id}/password`, { password }), 'Password saved to the list · extracting');
    onPassword('');
  };

  return (
    <section ref={cardRef} className="rounded-xl bg-surface-1" style={{ border: `1px solid ${border}` }}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-4 pl-3">
        <button
          type="button"
          title={open ? 'Hide links' : 'Show links'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-2 transition-transform hover:bg-surface-2 hover:text-text-1"
          style={{ transform: open ? 'rotate(0deg)' : 'rotate(-90deg)' }}
          onClick={() => onOpen(!open)}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate text-[15px] font-semibold" title={pkg.name}>{pkg.name}</span>
            <span className="flex h-[22px] shrink-0 items-center gap-1.5 rounded px-2 font-mono text-[10px] font-medium tracking-[0.06em]" style={{ background: chip.bg, color: chip.fg }}>
              {chip.spin ? <Spin /> : null}
              {chip.label}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[13px] text-text-3">
            <span style={{ color: badCount ? '#FF6369' : pkg.checkingCount ? '#A8A6A0' : '#85837D' }}>{countsLabel(pkg)}</span>
            {total ? <span className="font-mono text-xs">{bytesLabel(total)}</span> : null}
            <span>{pkg.source === 'clipboard' ? 'Clipboard' : 'Pasted'} · {relativeTimeLabel(pkg.createdAt)}</span>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {showStart ? (
            <button
              type="button"
              disabled={!canStart || Boolean(busy)}
              title={startTip}
              className="flex h-9 items-center gap-[7px] whitespace-nowrap rounded-lg px-4 text-[13px] font-semibold disabled:cursor-not-allowed"
              style={{ background: canStart ? '#E8BC5A' : '#1C1C21', color: canStart ? '#1A1200' : '#4A4943' }}
              onClick={() => { if (canStart) void run('start', () => postJson(`/api/downloads/${pkg.id}/start`)); }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
              {partial ? 'Resume' : 'Start'}
            </button>
          ) : null}
          {showCancel ? (
            <button
              type="button"
              title="Stop and keep partial files"
              className="flex h-9 items-center gap-[7px] whitespace-nowrap rounded-lg border border-line px-3.5 text-[13px] font-medium hover:border-[#FF636966] hover:bg-[#FF63691a] hover:text-danger"
              onClick={() => { void run('cancel', () => postJson(`/api/downloads/${pkg.id}/cancel`), 'Stopped · partial files kept for Resume'); }}
            >
              <span className="text-[9px]">■</span>Cancel
            </button>
          ) : null}
          {showRecheck ? (
            <button
              type="button"
              title="Check every link with the host again"
              disabled={Boolean(busy)}
              className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line px-3.5 text-[13px] font-medium hover:bg-surface-2 disabled:opacity-50"
              onClick={() => { void run('recheck', () => postJson(`/api/downloads/${pkg.id}/recheck`)); }}
            >
              ↻ Recheck
            </button>
          ) : null}
          <button
            type="button"
            title="Delete package"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-text-3 hover:bg-surface-2 hover:text-danger"
            onClick={() => { void run('delete', () => deleteJson(`/api/downloads/${pkg.id}`), `Deleted ${pkg.name}`); }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
          </button>
        </div>
      </div>

      {hasBar ? (
        <div className="flex items-center gap-3.5 px-4 pb-4 pl-14">
          <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-surface-3">
            <div className="h-full rounded-[3px] transition-[width] duration-[400ms] ease-linear" style={{ width: `${pct}%`, background: downloading ? '#E8BC5A' : '#4A4943' }} />
          </div>
          <span className="min-w-[220px] text-right font-mono text-xs text-text-2">{barLabel}</span>
        </div>
      ) : null}

      {pkg.status === 'extracting' ? (
        <div className="flex items-center gap-3.5 px-4 pb-4 pl-14">
          <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-surface-3">
            <div className="h-full rounded-[3px] transition-[width] duration-[400ms] ease-linear" style={{ width: `${Math.round(pkg.extractPercent)}%`, background: '#8FB3E3' }} />
          </div>
          <span className="min-w-[220px] text-right font-mono text-xs" style={{ color: '#8FB3E3' }}>7-Zip · extracting {Math.round(pkg.extractPercent)}%</span>
        </div>
      ) : null}

      {pkg.status === 'needs_password' ? (
        <form
          className="mx-4 mb-4 ml-14 flex flex-wrap items-center gap-3 rounded-[10px] border border-[#E8BC5A4d] bg-[#E8BC5A14] p-3.5"
          onSubmit={(event) => { event.preventDefault(); tryPassword(); }}
        >
          <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-0.5">
            <span className="text-sm font-medium">None of the saved passwords opened this archive</span>
            <span className="text-[13px] text-text-2">Tried {pkg.passwordTriedCount} saved password{pkg.passwordTriedCount === 1 ? '' : 's'}. A password that works is saved to the list.</span>
          </div>
          <input
            className="h-[38px] min-w-0 flex-[0_1_220px] rounded-lg border border-line bg-bg px-3 font-mono text-[13px] outline-none focus:border-accent"
            placeholder="Archive password"
            value={password}
            onChange={(event) => onPassword(event.target.value)}
          />
          <button type="submit" className="flex h-[38px] items-center whitespace-nowrap rounded-lg bg-accent px-4 text-[13px] font-semibold text-accent-on hover:bg-accent-hover">
            Try and extract
          </button>
        </form>
      ) : null}

      {note ? (
        <div className="px-4 pb-4 pl-14 text-[13px]" style={{ color: pkg.status === 'extracted' ? '#85837D' : '#A8A6A0' }}>{note}</div>
      ) : null}

      {open ? <PartTable pkg={pkg} /> : null}
    </section>
  );
};

const PartTable = ({ pkg }: { pkg: IDownloadPackage }) => {
  const finishedPkg = pkg.status === 'extracting' || pkg.status === 'extracted' || pkg.status === 'needs_password';
  const canEdit = pkg.status === 'incomplete' || pkg.status === 'collected' || pkg.status === 'checking';
  return (
    <div className="overflow-x-auto border-t border-line">
      <div className="grid min-w-[640px] grid-cols-[28px_minmax(0,1.3fr)_76px_minmax(0,1fr)_170px_32px] items-center gap-3 border-b border-surface-2 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.08em] text-text-3">
        <span /><span>File</span><span className="text-right">Size</span><span>Host</span><span>Progress</span><span />
      </div>
      {pkg.parts.map((part, index) => (
        <PartRow key={part.id} pkg={pkg} part={part} first={index === 0} finishedPkg={finishedPkg} canEdit={canEdit} />
      ))}
    </div>
  );
};

const PartRow = ({
  pkg,
  part,
  first,
  finishedPkg,
  canEdit,
}: {
  pkg: IDownloadPackage;
  part: IDownloadPart;
  first: boolean;
  finishedPkg: boolean;
  canEdit: boolean;
}) => {
  const bad = part.availability === 'offline' || part.availability === 'unsupported';
  const supported = hostSupported(part.hostId);
  const done = part.status === 'done' || (part.bytesTotal > 0 && part.bytesDone >= part.bytesTotal);
  const running = part.status === 'downloading';
  const showBar = part.availability === 'online' && (pkg.status === 'downloading' || pkg.status === 'queued' || part.bytesDone > 0) && !finishedPkg;
  const state = part.availability === 'checking'
    ? 'Checking…'
    : bad
      ? (part.availability === 'offline' ? 'Offline' : 'Unsupported')
      : finishedPkg
        ? 'Done'
        : showBar
          ? (done ? 'Done' : running ? `${part.percent}%` : part.bytesDone > 0 ? `${part.percent}% · waiting` : 'Waiting for slot')
          : part.availability === 'unchecked'
            ? 'Not checked'
            : 'Online';
  const stateColor = bad ? '#FF6369' : done || !showBar ? '#85837D' : running ? '#F2F0EB' : '#85837D';
  const barColor = done ? '#3DD68C' : running ? '#E8BC5A' : '#4A4943';

  return (
    <div
      className="grid min-h-11 min-w-[640px] grid-cols-[28px_minmax(0,1.3fr)_76px_minmax(0,1fr)_170px_32px] items-center gap-3 px-4 py-1"
      style={{ borderTop: first ? 0 : '1px solid #1C1C21' }}
    >
      <span className="flex justify-center">
        {part.availability === 'online' ? (
          <span title="Online" className="flex h-5 w-5 items-center justify-center rounded-full bg-[#3DD68C22] text-[11px] font-bold text-success">✓</span>
        ) : null}
        {bad ? (
          <span title={part.availability === 'offline' ? 'Offline' : 'Unsupported host'} className="flex h-5 w-5 items-center justify-center rounded-full bg-[#FF636922] text-[11px] font-bold text-danger">✕</span>
        ) : null}
        {part.availability === 'checking' ? (
          <span title="Checking" className="text-text-2"><Spin size={14} /></span>
        ) : null}
        {part.availability === 'unchecked' ? (
          <span title="Not checked" className="flex h-5 w-5 items-center justify-center rounded-full border-[1.5px] border-dashed border-[#4A4943] text-[11px] text-text-3">?</span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-[13px]" style={{ color: bad ? '#A8A6A0' : '#F2F0EB' }} title={part.fileName || part.url}>{part.fileName || part.url}</span>
        {part.availabilityError && bad ? <span className="text-xs text-danger">{part.availabilityError}</span> : null}
      </span>
      <span className="text-right font-mono text-xs text-text-2">{part.size ? bytesLabel(part.size) : '—'}</span>
      <span className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.04em]" style={{ background: supported ? '#26262D' : '#FF636915', color: supported ? '#A8A6A0' : '#FF6369' }}>{part.hostLabel}</span>
        <span className="truncate font-mono text-[11px] text-text-3" title={part.url}>{urlShort(part.url)}</span>
      </span>
      <span className="flex min-w-0 items-center gap-2">
        {showBar ? (
          <span className="h-1 flex-1 overflow-hidden rounded-sm bg-surface-3">
            <span className="block h-full rounded-sm transition-[width] duration-[400ms] ease-linear" style={{ width: `${part.percent}%`, background: barColor }} />
          </span>
        ) : null}
        <span className="whitespace-nowrap font-mono text-[11px]" style={{ color: stateColor }}>{state}</span>
      </span>
      <span className="flex justify-center">
        {canEdit && bad ? (
          <button
            type="button"
            title="Remove this link"
            className="flex h-7 w-7 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-danger"
            onClick={() => { void deleteJson(`/api/downloads/${pkg.id}/parts/${part.id}`); }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        ) : null}
      </span>
    </div>
  );
};

interface IMatchHit {
  id: number | string;
  title: string;
  year?: number | null;
}

const IntakeRow = ({ row, first }: { row: IDownloadIntake; first: boolean }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<IMatchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState('');
  const [startedMove, setStartedMove] = useState(false);
  const [dest, setDest] = useState(row.proposedPath || '');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    setDest(row.proposedPath || '');
  }, [row.proposedPath]);

  useEffect(() => {
    if (row.status === 'copied') setStartedMove(false);
    if (row.status === 'review' && row.error) setStartedMove(false);
  }, [row.status, row.error]);

  const search = async () => {
    const q = query.trim();
    if (!q) {
      setError('Type a title to search');
      return;
    }
    setError('');
    setSearching(true);
    try {
      const data = await getJson<IMatchHit[]>(`/api/metadata/search?type=movie&q=${encodeURIComponent(q)}`);
      setHits(data);
      if (!data.length) setError('No TMDB results for that title');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const run = async (label: string, work: () => Promise<unknown>) => {
    setBusy(label);
    setError('');
    try { await work(); } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not file');
    }
    setBusy('');
  };

  const moving = row.status === 'moving' || busy === 'file' || startedMove;
  const needsAction = row.status === 'review' || row.status === 'unmatched' || row.status === 'failed';
  const noteColor = row.status === 'review' || row.status === 'unmatched' || row.status === 'moving' || startedMove ? '#E8BC5A' : row.status === 'failed' ? '#FF6369' : '#85837D';
  const pct = Math.min(100, Math.max(0, Math.round(row.filePercent || 0)));
  const note = picked && row.status === 'review' && !moving
    ? `Updated name to ${picked}. Move it if the path looks right.`
    : moving && row.status !== 'moving'
      ? 'Starting the move…'
      : intakeNote(row);

  return (
    <div className="flex items-start gap-3 px-5 py-3" style={{ borderTop: first ? 0 : '1px solid #1C1C21' }}>
      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: INTAKE_DOT[row.status] }} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-[13px] font-medium" title={row.title || row.sourcePath}>{row.title || row.sourcePath}</span>
        <span className="text-xs leading-[1.4]" style={{ color: noteColor }}>{note}</span>
        {row.status === 'review' && !moving ? (
          <input
            className="h-9 w-full rounded-lg border border-line bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-accent"
            value={dest}
            onChange={(event) => setDest(event.target.value)}
            title="Destination path"
          />
        ) : (
          <span className="break-all font-mono text-[11px] leading-[1.45] text-text-3">{row.destPath || row.proposedPath || row.sourcePath}</span>
        )}
        {moving ? (
          <div className="flex items-center gap-2.5 pt-1">
            <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-surface-3">
              <div className="h-full rounded-[3px] bg-accent transition-[width] duration-300" style={{ width: `${pct > 0 ? pct : 4}%` }} />
            </div>
            <span className="shrink-0 font-mono text-[11px] text-accent">{pct > 0 ? `${pct}%` : '…'}</span>
          </div>
        ) : null}
        {needsAction && !moving ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {row.status === 'review' ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                className="flex h-8 items-center rounded-md bg-accent px-3 text-[12px] font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
                onClick={() => {
                  setOpen(false);
                  void run('file', async () => {
                    await postJson(`/api/downloads/intake/${row.id}/file`, { destPath: dest });
                    setStartedMove(true);
                  });
                }}
              >
                Move as this
              </button>
            ) : null}
            <button
              type="button"
              className="flex h-8 items-center rounded-md px-3 text-[12px] font-medium"
              style={{ background: open ? 'transparent' : '#26262D', color: '#F2F0EB', border: `1px solid ${open ? '#2E2E36' : '#26262D'}` }}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? 'Hide matches' : row.status === 'unmatched' ? 'Find a match' : 'Wrong title?'}
            </button>
            {row.status !== 'failed' ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                className="flex h-8 items-center rounded-md px-3 text-[12px] font-medium text-text-3 hover:bg-surface-2 hover:text-text-1"
                onClick={() => { void run('skip', () => postJson(`/api/downloads/intake/${row.id}/skip`)); }}
              >
                Skip
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? <span className="text-xs text-danger">{error}</span> : null}
        {open && !moving ? (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-bg p-2.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-text-3">Search TMDB for a different title</span>
            <div className="flex h-[34px] items-center gap-2 rounded-md border border-line px-2.5 focus-within:border-accent">
              <span className="text-text-3">⌕</span>
              <input
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }}
                placeholder="e.g. Ferris Bueller"
              />
              <button type="button" className="text-[12px] font-medium text-accent" onClick={() => { void search(); }}>
                {searching ? 'Searching…' : 'Go'}
              </button>
            </div>
            {hits.length ? <span className="text-[11px] text-text-3">{hits.length} result{hits.length === 1 ? '' : 's'}</span> : null}
            {hits.map((hit) => (
              <div key={String(hit.id)} className="flex items-center gap-2 rounded-md px-1 py-1.5">
                <span className="min-w-0 flex-1 truncate text-[13px]">{hit.title} {hit.year ? <span className="font-mono text-xs text-text-3">{hit.year}</span> : null}</span>
                <button
                  type="button"
                  className="shrink-0 text-[12px] font-semibold text-accent"
                  onClick={() => {
                    void run('propose', async () => {
                      await postJson(`/api/downloads/intake/${row.id}/propose`, { title: hit.title, year: hit.year ?? null });
                      setPicked(hit.year ? `${hit.title} (${hit.year})` : hit.title);
                      setOpen(false);
                      setHits([]);
                    });
                  }}
                >
                  Use this name
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
};
