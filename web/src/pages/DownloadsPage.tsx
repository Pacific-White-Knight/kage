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
import { BusyLabel } from '../components/BusyLabel';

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

const INTAKE_CHIP: Record<IDownloadIntake['status'], { label: string; bg: string; fg: string; spin?: boolean }> = {
  pending: { label: 'PENDING', bg: '#26262D', fg: '#A8A6A0' },
  review: { label: 'NEEDS REVIEW', bg: '#E8BC5A22', fg: '#E8BC5A' },
  moving: { label: 'MOVING', bg: '#E8BC5A22', fg: '#E8BC5A', spin: true },
  copied: { label: 'FILED', bg: '#3DD68C22', fg: '#3DD68C' },
  unmatched: { label: 'NO MATCH', bg: '#E8BC5A22', fg: '#E8BC5A' },
  skipped: { label: 'SKIPPED', bg: '#26262D', fg: '#A8A6A0' },
  failed: { label: 'FAILED', bg: '#FF636922', fg: '#FF6369' },
};

type ToastKind = 'ok' | 'warn' | 'err';
type Toast = { text: string; kind: ToastKind };
type IntakeBlock = { key: string; rows: IDownloadIntake[]; season: boolean };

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

const intakeNote = (row: IDownloadIntake, season: boolean, count: number) => {
  if (row.status === 'copied') return season
    ? `Moved ${count} episode${count === 1 ? '' : 's'} into Season ${String(row.seasonNumber || 0).padStart(2, '0')} · library scan queued`
    : 'Moved into the library · copy verified, source deleted · scan queued';
  if (row.status === 'moving') {
    const pct = Math.round(row.filePercent || 0);
    const dest = row.kind === 'episode' ? 'TV folder' : 'movies folder';
    return pct > 0 ? `Copying into the ${dest} · ${pct}%` : 'Starting the move…';
  }
  if (row.status === 'review') return season
    ? (count > 1
      ? `These ${count} episodes will be renamed and moved into Season ${String(row.seasonNumber || 0).padStart(2, '0')}.`
      : `This episode will be renamed and moved into Season ${String(row.seasonNumber || 0).padStart(2, '0')}.`)
    : 'This is the Plex folder and file name. Move it if it looks right, or pick a different title.';
  if (row.status === 'unmatched') return row.error || 'No TMDB match. Search for the title to file it.';
  if (row.status === 'skipped') return 'Skipped · left in the download folder';
  if (row.status === 'failed') return row.error || 'Filing failed';
  return 'Waiting to file';
};

const epCode = (row: IDownloadIntake) => {
  if (row.seasonNumber == null || row.episodeNumber == null) return '';
  return `S${String(row.seasonNumber).padStart(2, '0')}E${String(row.episodeNumber).padStart(2, '0')}`;
};

const pathDir = (value: string) => {
  const cut = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'));
  return cut > 0 ? value.slice(0, cut) : value;
};

const pathBase = (value: string) => {
  const cut = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'));
  return cut >= 0 ? value.slice(cut + 1) : value;
};

const pathUnder = (filePath: string, dir: string | null) => {
  if (!dir) return false;
  const file = filePath.replace(/\//g, '\\').toLowerCase();
  const root = dir.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
  return file === root || file.startsWith(`${root}\\`);
};

const kindLabel = (kind: IDownloadIntake['kind']) => {
  if (kind === 'episode') return 'EPISODE';
  if (kind === 'movie') return 'MOVIE';
  if (kind === 'music') return 'MUSIC';
  return 'UNKNOWN';
};

const moveLabel = (kind: IDownloadIntake['kind']) => {
  if (kind === 'episode') return 'Move to TV';
  if (kind === 'music') return 'Move to music';
  return 'Move to movies';
};

const pathCaption = (row: IDownloadIntake) => {
  if (row.status === 'copied') return 'NOW AT';
  if (row.status === 'review' && (row.proposedPath || row.destPath)) return 'WILL BE FILED AS';
  return 'IN DOWNLOAD FOLDER';
};

const intakeWarn = (row: IDownloadIntake) => row.status === 'review' || row.status === 'unmatched' || row.status === 'moving';

const fileAsTitle = (rows: IDownloadIntake[]) => {
  const lead = rows[0];
  if (lead.kind === 'episode') {
    const season = lead.seasonNumber != null ? `Season ${String(lead.seasonNumber).padStart(2, '0')}` : '';
    if (rows.length > 1) return `${lead.title || 'TV'}${season ? ` · ${season}` : ''}`;
    return `${lead.title || 'TV'}${epCode(lead) ? ` · ${epCode(lead)}` : season ? ` · ${season}` : ''}`;
  }
  return lead.title || pathBase(lead.sourcePath);
};

/**
 * Blocks to file: one per movie/file, one per TV season group. A season block lists every episode
 * of its group from `all` (the whole intake), because "Move to TV" files the whole group, including
 * episodes that came in other downloads.
 */
const intakeBlocksOf = (rows: IDownloadIntake[], all: IDownloadIntake[] = rows): IntakeBlock[] => {
  const order: string[] = [];
  const map = new Map<string, IDownloadIntake[]>();
  for (const row of rows) {
    const key = row.kind === 'episode' && row.groupKey ? `g:${row.groupKey}` : `r:${row.id}`;
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key)?.push(row);
  }
  return order.map((key) => {
    const own = map.get(key) || [];
    const groupKey = own[0]?.kind === 'episode' ? own[0].groupKey : null;
    const members = groupKey ? all.filter((row) => row.kind === 'episode' && row.groupKey === groupKey) : own;
    const grouped = (members.length ? members : own).slice().sort((a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0));
    return { key, rows: grouped, season: Boolean(grouped[0]?.kind === 'episode' && grouped[0]?.groupKey) };
  });
};

const intakeForPackage = (pkg: IDownloadPackage, intake: IDownloadIntake[]) =>
  intake.filter((row) => row.packageId === pkg.id || (!row.packageId && pathUnder(row.sourcePath, pkg.destDir)));

const looseIntakeOf = (packages: IDownloadPackage[], intake: IDownloadIntake[]) =>
  intake.filter((row) => !packages.some((pkg) => row.packageId === pkg.id || (!row.packageId && pathUnder(row.sourcePath, pkg.destDir))));

const blockChip = (rows: IDownloadIntake[]) => {
  if (rows.some((row) => row.status === 'moving')) return INTAKE_CHIP.moving;
  if (rows.some((row) => row.status === 'unmatched')) return INTAKE_CHIP.unmatched;
  if (rows.some((row) => row.status === 'review')) return INTAKE_CHIP.review;
  if (rows.some((row) => row.status === 'failed')) return INTAKE_CHIP.failed;
  if (rows.every((row) => row.status === 'copied')) return INTAKE_CHIP.copied;
  if (rows.every((row) => row.status === 'skipped')) return INTAKE_CHIP.skipped;
  return INTAKE_CHIP[rows[0].status];
};

const Spin = ({ size = 9 }: { size?: number }) => (
  <span
    className="kg-spin inline-block shrink-0 rounded-full border-[1.5px] border-current border-r-transparent"
    style={{ width: size, height: size }}
  />
);

const StatusChip = ({ chip }: { chip: { label: string; bg: string; fg: string; spin?: boolean } }) => (
  <span className="flex h-[22px] shrink-0 items-center gap-1.5 rounded px-2 font-mono text-[10px] font-medium tracking-[0.06em]" style={{ background: chip.bg, color: chip.fg }}>
    {chip.spin ? <Spin /> : null}
    {chip.label}
  </span>
);

export const DownloadsPage = () => {
  const [packages, setPackages] = useState<IDownloadPackage[]>([]);
  const [progress, setProgress] = useState<IDownloadProgress | null>(null);
  const [intake, setIntake] = useState<IDownloadIntake[]>([]);
  const [text, setText] = useState('');
  const [archivePassword, setArchivePassword] = useState('');
  const [adding, setAdding] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Toast | null>(null);
  const prevStatus = useRef<Record<string, IDownloadPackage['status']>>({});
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const toastTimer = useRef<number>(0);
  const desktop = Boolean(window.mediaNinja);

  const flash = (message: string, kind: ToastKind = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ text: message, kind });
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (!addOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAddOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addOpen]);

  useEffect(() => {
    let source: EventSource | null = null;
    let retry = 0;
    let stopped = false;

    const applySnapshot = (data: IDownloadSnapshot | IDownloadProgress) => {
      const next = 'progress' in data ? data.progress : data;
      setProgress(next);
      if (Array.isArray(next.packages)) setPackages(next.packages);
      const nextIntake = 'intake' in data ? data.intake : next.intake;
      if (nextIntake) setIntake(nextIntake);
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
  const loose = useMemo(() => intakeBlocksOf(looseIntakeOf(packages, intake), intake), [packages, intake]);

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
      setAddOpen(false);
      setText('');
      setArchivePassword('');
      setOpenIds((prev) => ({ ...prev, [result.package.id]: true }));
      if (result.created) {
        flash(`Added ${result.partCount} links · checking with the host`);
      } else {
        flash(`Already in the queue as ${result.package.name}`, 'warn');
        window.setTimeout(() => cardRefs.current[result.package.id]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not add links', 'err');
    } finally {
      setAdding(false);
    }
  };

  const scanInbox = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const result = await postJson<{ videos: number; removed: number; created: number }>('/api/downloads/inbox/scan');
      flash(result.created
        ? `Found ${result.created} new file${result.created === 1 ? '' : 's'} in the download folder`
        : 'No new files in the download folder');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not scan the download folder', 'err');
    } finally {
      setScanning(false);
    }
  };

  const dropPackage = (id: string) => {
    setPackages((prev) => prev.filter((row) => row.id !== id));
    setIntake((prev) => prev.filter((row) => row.packageId !== id));
  };

  const overall = progress?.overall;
  const overallPct = overall?.percent || 0;
  const toastMark = toast?.kind === 'warn' ? '!' : toast?.kind === 'err' ? '✕' : '✓';
  const toastColor = toast?.kind === 'warn' ? '#E8BC5A' : toast?.kind === 'err' ? '#FF6369' : '#3DD68C';
  const empty = packages.length === 0 && loose.length === 0;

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
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            title={scanning ? 'Scanning the download folder…' : 'Scan folder · find files you copied into the download folder'}
            disabled={scanning}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-2 text-text-1 hover:bg-surface-3 disabled:opacity-70"
            onClick={() => { void scanInbox(); }}
          >
            <span className={scanning ? 'kg-spin flex' : 'flex'}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 11a8 8 0 1 0-2.3 5.7" />
                <path d="M20 4v7h-7" />
              </svg>
            </span>
          </button>
          <Link
            to="/settings#downloader"
            title="Downloader settings"
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-2 text-text-1 hover:bg-surface-3"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
              <circle cx="15" cy="7" r="2" />
              <circle cx="9" cy="17" r="2" />
            </svg>
          </Link>
          <button
            type="button"
            className="flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent pl-3 pr-4 text-sm font-semibold text-accent-on hover:bg-accent-hover"
            onClick={() => setAddOpen(true)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            Add links
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-4 pb-16">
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
            <span className="flex items-baseline gap-2"><span>Packages</span><span className="font-mono text-text-1">{overall?.activePackages || 0} / {overall?.packageLimit || 5}</span></span>
            <span className="flex items-baseline gap-2"><span>Chunks</span><span className="font-mono text-text-1">{overall?.activeChunks || 0} / {overall?.chunkLimit || 20}</span></span>
            <span className="flex items-baseline gap-2"><span>Waiting for a slot</span><span className="font-mono text-text-1">{overall?.waitingChunks || 0}</span></span>
            <span className="ml-auto font-mono text-text-3">{etaLabel(overall?.etaSeconds)}</span>
          </div>
        </div>

        {loose.map((block) => (
          <ScanCard key={block.key} block={block} />
        ))}

        {packages.map((pkg) => (
          <PackageCard
            key={pkg.id}
            pkg={pkg}
            files={intakeBlocksOf(intakeForPackage(pkg, intake), intake)}
            open={openIds[pkg.id] ?? !['extracted', 'needs_password', 'failed'].includes(pkg.status)}
            password={passwords[pkg.id] || ''}
            onOpen={(value) => setOpenIds((prev) => ({ ...prev, [pkg.id]: value }))}
            onPassword={(value) => setPasswords((prev) => ({ ...prev, [pkg.id]: value }))}
            onToast={flash}
            onRemoved={dropPackage}
            cardRef={(node) => { cardRefs.current[pkg.id] = node; }}
          />
        ))}

        {empty ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line px-6 py-[72px] text-center">
            <span className="font-display text-[22px] font-medium">Nothing in the queue</span>
            <span className="text-sm text-text-3">Add links from a post, or copy files into the download folder and press Scan.</span>
          </div>
        ) : null}
      </div>

      {addOpen ? (
        <>
          <div className="fixed inset-0 z-50 bg-[#000000a6]" onClick={() => setAddOpen(false)} />
          <form
            className="fixed left-1/2 top-1/2 z-[51] flex w-[560px] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-[14px] border border-line bg-surface-1 p-5 shadow-[0_30px_80px_#000000cc]"
            onSubmit={(event) => { void add(event); }}
          >
            <div className="flex items-center gap-3">
              <span className="font-display text-[22px] font-bold">Add links</span>
              <button type="button" className="ml-auto text-[13px] text-accent hover:text-accent-hover" onClick={() => setText(SAMPLE)}>Paste sample post</button>
              <button
                type="button"
                title="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-text-2 hover:bg-surface-2 hover:text-text-1"
                onClick={() => setAddOpen(false)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            <textarea
              autoFocus
              rows={8}
              className="min-h-[168px] w-full resize-y rounded-lg bg-bg px-3 py-3 font-mono text-xs leading-[1.55] text-text-1 outline-none"
              style={{ border: `1px solid ${pasteBorder}` }}
              placeholder="Paste a whole post or a list of links. Rapidgator links are picked out of the text; one paste becomes one package."
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {hasText ? <span className="text-xs" style={{ color: foundColor }}>{foundLabel}</span> : null}
            <input
              className="h-10 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] outline-none"
              placeholder="Archive password (optional)"
              value={archivePassword}
              onChange={(event) => setArchivePassword(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <span className="flex min-w-0 flex-[1_1_240px] items-center gap-2 text-xs leading-[1.45] text-text-3">
                <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: desktop ? '#3DD68C' : '#4A4943' }} />
                {desktop
                  ? 'Clipboard watcher is on in the desktop app. Links you copy on this PC land here automatically.'
                  : 'Open the desktop app on this PC to grab copied links automatically.'}
              </span>
              <button
                type="submit"
                disabled={!found.length || adding}
                className="flex h-[42px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-[18px] text-sm font-semibold disabled:cursor-not-allowed"
                style={{ background: found.length ? '#E8BC5A' : '#1C1C21', color: found.length ? '#1A1200' : '#4A4943' }}
              >
                <BusyLabel busy={adding} label="Add and check links" busyLabel="Adding…" />
              </button>
            </div>
          </form>
        </>
      ) : null}

      {toast ? (
        <div className="fixed bottom-6 left-6 z-40 flex items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
          <span style={{ color: toastColor }}>{toastMark}</span>
          {toast.text}
        </div>
      ) : null}
    </PageShell>
  );
};

const ScanCard = ({ block }: { block: IntakeBlock }) => {
  const lead = block.rows[0];
  const chip = blockChip(block.rows);
  const warn = block.rows.some(intakeWarn);
  const size = block.rows.reduce((sum, row) => sum + (row.size || 0), 0);
  const [busy, setBusy] = useState('');

  const remove = async () => {
    setBusy('dismiss');
    try {
      await deleteJson(block.season ? `/api/downloads/intake/${lead.id}/group` : `/api/downloads/intake/${lead.id}`);
    } catch { /* list refresh follows */ }
    setBusy('');
  };

  return (
    <section className="rounded-xl bg-surface-1" style={{ border: `1px solid ${warn ? '#E8BC5A4d' : '#2E2E36'}` }}>
      <div className="flex items-center gap-3 px-4 py-4 pl-3">
        <div title="Found in the download folder" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-3">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
        </div>
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate text-[15px] font-semibold" title={pathBase(lead.sourcePath)}>{pathBase(lead.sourcePath)}</span>
            <StatusChip chip={chip} />
          </div>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[13px] text-text-3">
            {size ? <span className="font-mono text-xs">{bytesLabel(size)}</span> : null}
            <span>Found by scan · {relativeTimeLabel(lead.createdAt)}</span>
          </div>
        </div>
        <button
          type="button"
          title={lead.status === 'copied' ? 'Clear from list' : 'Remove from this list'}
          disabled={Boolean(busy)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-3 hover:bg-surface-2 hover:text-danger disabled:opacity-50"
          onClick={() => { void remove(); }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
        </button>
      </div>
      <FilingBox rows={block.rows} season={block.season} />
    </section>
  );
};

const PackageCard = ({
  pkg,
  files,
  open,
  password,
  onOpen,
  onPassword,
  onToast,
  onRemoved,
  cardRef,
}: {
  pkg: IDownloadPackage;
  files: IntakeBlock[];
  open: boolean;
  password: string;
  onOpen: (open: boolean) => void;
  onPassword: (value: string) => void;
  onToast: (text: string, kind?: ToastKind) => void;
  onRemoved: (id: string) => void;
  cardRef: (node: HTMLElement | null) => void;
}) => {
  const [busy, setBusy] = useState('');
  const filingChip = files.length ? blockChip(files.flatMap((block) => block.rows)) : null;
  const chip = filingChip || CHIP[pkg.status];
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
  const waiting = files.some((block) => block.rows.some(intakeWarn));
  const border = waiting
    ? '#E8BC5A4d'
    : pkg.status === 'needs_password'
      ? '#E8BC5A4d'
      : pkg.status === 'incomplete'
        ? '#FF636940'
        : '#2E2E36';
  const startTip = canStart
    ? 'Queue this package'
    : pkg.status === 'checking'
      ? 'Waiting for the link check'
      : 'Every link must be online before starting';
  const barLabel = `${bytesLabel(done)} of ${bytesLabel(total)} · ${pct}%${downloading ? ` · ${runningChunks} chunks running` : pkg.status === 'queued' ? ' · waiting for a package slot' : ' · paused'}`;
  const note = files.length
    ? ''
    : pkg.status === 'incomplete'
      ? 'Remove the bad links and press Recheck, or Recheck later if a file may be back.'
      : pkg.status === 'checking'
        ? 'Checking each link with the host. Start unlocks when every part is online.'
        : pkg.status === 'extracted'
          ? 'Extracted with 7-Zip. Archive parts are left in the download folder.'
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
            <StatusChip chip={chip} />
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
            onClick={() => {
              void run('delete', async () => {
                await deleteJson(`/api/downloads/${pkg.id}`);
                onRemoved(pkg.id);
              }, `Deleted ${pkg.name}`);
            }}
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
            className="h-[38px] min-w-0 flex-[0_1_220px] rounded-lg border border-line bg-bg px-3 font-mono text-[13px] outline-none"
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

      {files.map((block) => (
        <FilingBox key={block.key} rows={block.rows} season={block.season} />
      ))}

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

const FilingBox = ({ rows, season }: { rows: IDownloadIntake[]; season: boolean }) => {
  const lead = rows[0];
  const [open, setOpen] = useState(lead.status === 'unmatched');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<IMatchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState('');
  const [startedMove, setStartedMove] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (rows.every((row) => row.status === 'copied')) setStartedMove(false);
    if (rows.some((row) => row.status === 'review' && row.error)) setStartedMove(false);
  }, [rows]);

  const searchType = season || lead.kind === 'episode' ? 'tv' : 'movie';

  const search = async () => {
    const q = query.trim();
    if (!q) {
      setError('Type a title and press Enter');
      return;
    }
    setError('');
    setSearching(true);
    try {
      const data = await getJson<IMatchHit[]>(`/api/metadata/search?type=${searchType}&q=${encodeURIComponent(q)}`);
      setHits(data);
      if (!data.length) setError('No results on TMDB');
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

  const moving = rows.some((row) => row.status === 'moving') || busy === 'file' || startedMove;
  const unmatched = rows.some((row) => row.status === 'unmatched') && !rows.some((row) => row.status === 'review');
  const needsAction = !moving && rows.some((row) => row.status === 'review' || row.status === 'unmatched' || row.status === 'failed');
  const canMove = rows.some((row) => row.status === 'review');
  const hasMatch = Boolean(lead.title) && !unmatched;
  const warn = intakeWarn(lead) || moving;
  const pct = Math.round(rows.reduce((sum, row) => sum + (row.status === 'copied' ? 100 : row.filePercent || 0), 0) / Math.max(1, rows.length));
  const copied = rows.filter((row) => row.status === 'copied').length;
  const pathValue = season && rows.length > 1
    ? pathDir(lead.destPath || lead.proposedPath || lead.sourcePath)
    : (lead.destPath || lead.proposedPath || lead.sourcePath);
  const noteColor = moving || unmatched || rows.some((row) => row.status === 'review') ? '#E8BC5A' : rows.some((row) => row.status === 'failed') ? '#FF6369' : '#85837D';
  const note = picked && !moving
    ? `Updated name to ${picked}. Move it if the path looks right.`
    : moving
      ? (pct > 0 ? (season ? `Moving ${copied}/${rows.length} · ${pct}%` : `Copying · ${pct}%`) : 'Starting the move…')
      : intakeNote(lead, season, rows.length);
  const resultsLabel = !query.trim()
    ? 'Type a title and press Enter'
    : searching
      ? 'Searching…'
      : error || (hits.length ? `${hits.length} result${hits.length === 1 ? '' : 's'}` : '');

  return (
    <div className="mx-4 mb-4 ml-14 flex flex-col gap-3 rounded-[10px] border bg-bg p-3.5" style={{ borderColor: warn ? '#E8BC5A4d' : '#2E2E36' }}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-[10px] tracking-[0.08em] text-text-3">FILE AS</span>
          <span className="min-w-0 truncate text-sm font-semibold" title={fileAsTitle(rows)}>{fileAsTitle(rows)}</span>
          <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] tracking-[0.08em] text-text-2">{kindLabel(lead.kind)}</span>
        </div>
        <span className="text-xs leading-[1.45]" style={{ color: noteColor }}>{note}</span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="font-mono text-[10px] tracking-[0.08em] text-text-3">{pathCaption(lead)}</span>
        <span className="break-all rounded-lg border border-line bg-surface-1 px-3 py-[9px] font-mono text-xs leading-[1.45]">{pathValue}</span>
      </div>
      {season && rows.length > 1 ? (
        <div className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface-1 px-2.5 py-2">
          {rows.map((row) => (
            <div key={row.id} className="flex min-w-0 items-baseline gap-2">
              <span className="w-[52px] shrink-0 font-mono text-[11px] text-text-3">{epCode(row) || '—'}</span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs"
                title={row.destPath || row.proposedPath || row.sourcePath}
              >
                {pathBase(row.destPath || row.proposedPath || row.sourcePath)}
              </span>
              {row.status === 'copied' ? <span className="shrink-0 font-mono text-[10px] text-[#3DD68C]">done</span> : null}
              {row.status === 'moving' ? <span className="shrink-0 font-mono text-[10px] text-accent">{Math.round(row.filePercent || 0)}%</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      {moving ? (
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-surface-3">
            <div className="h-full rounded-[3px] bg-accent transition-[width] duration-300" style={{ width: `${pct > 0 ? pct : 4}%` }} />
          </div>
          <span className="shrink-0 font-mono text-[11px] text-accent">{pct > 0 ? `${pct}%` : '…'}</span>
        </div>
      ) : null}
      {needsAction ? (
        <div className="flex flex-wrap items-center gap-2">
          {canMove ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              className="flex h-[34px] shrink-0 items-center whitespace-nowrap rounded-lg bg-accent px-3 text-[13px] font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
              onClick={() => {
                setOpen(false);
                void run('file', async () => {
                  if (season) await postJson(`/api/downloads/intake/${lead.id}/group-file`);
                  else await postJson(`/api/downloads/intake/${lead.id}/file`);
                  setStartedMove(true);
                });
              }}
            >
              {season && rows.length > 1 ? `Move ${rows.length} episodes to TV` : moveLabel(lead.kind)}
            </button>
          ) : null}
          <button
            type="button"
            className="flex h-[34px] shrink-0 items-center whitespace-nowrap rounded-lg border border-line bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? 'Hide matches' : hasMatch ? 'Wrong title?' : 'Find a match'}
          </button>
          {lead.status !== 'failed' ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              className="flex h-[34px] shrink-0 items-center whitespace-nowrap px-2 text-[13px] text-text-3 hover:text-text-1"
              onClick={() => { void run('skip', () => postJson(season ? `/api/downloads/intake/${lead.id}/group-skip` : `/api/downloads/intake/${lead.id}/skip`)); }}
            >
              Skip
            </button>
          ) : null}
        </div>
      ) : null}
      {open && !moving ? (
        <div className="flex max-w-[640px] flex-col gap-2.5 rounded-[10px] border border-line bg-surface-1 p-3">
          <span className="font-mono text-[10px] tracking-[0.08em] text-text-3">SEARCH TMDB FOR A DIFFERENT TITLE</span>
          <div className="flex h-[38px] items-center gap-2 rounded-lg border border-line bg-bg px-3">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#85837D" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }}
              placeholder="Title, optionally with year"
            />
            <button type="button" className="shrink-0 py-1.5 pl-1.5 text-[13px] font-semibold text-accent" onClick={() => { void search(); }}>
              Go
            </button>
          </div>
          <span className="text-xs text-text-3">{resultsLabel}</span>
          {hits.length ? (
            <div className="flex max-h-[264px] flex-col overflow-y-auto">
              {hits.map((hit) => (
                <button
                  key={String(hit.id)}
                  type="button"
                  className="flex min-h-10 items-center gap-2.5 rounded-md px-2 text-left hover:bg-surface-2"
                  onClick={() => {
                    void run('propose', async () => {
                      if (season) {
                        await postJson(`/api/downloads/intake/${lead.id}/group-propose`, { title: hit.title, year: hit.year ?? null, tmdbId: Number(hit.id) });
                      } else {
                        await postJson(`/api/downloads/intake/${lead.id}/propose`, { title: hit.title, year: hit.year ?? null });
                      }
                      setPicked(hit.year ? `${hit.title} (${hit.year})` : hit.title);
                      setOpen(false);
                      setHits([]);
                    });
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-[13px]">{hit.title} {hit.year ? <span className="font-mono text-[11px] text-text-3">{hit.year}</span> : null}</span>
                  <span className="shrink-0 font-mono text-[10px] tracking-[0.08em] text-text-3">{searchType === 'tv' ? 'TV' : 'MOVIE'}</span>
                  <span className="shrink-0 text-xs font-semibold text-accent">Use this name</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
