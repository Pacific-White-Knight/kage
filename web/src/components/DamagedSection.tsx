import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getJson, postJson } from '../api';
import { sizeLabel } from '../lib/format';
import { IMediaFile, IScanProgress } from '../types';
import { TickBox } from './TickBox';
import { BusyLabel } from './BusyLabel';

interface IDeleteResult {
  removed: string[];
  failed: Array<{ id: string; basename: string; error: string }>;
}

interface IDamagedPayload {
  files: IMediaFile[];
  coverRetryCount: number;
  /** Where the server moves deleted files: "Recycle Bin" (Windows) or "Trash". */
  trash?: string;
}

interface IDiagnoseResult {
  ok: boolean;
  exists: boolean;
  command: string;
  stdout: string;
  stderr: string;
  error?: string;
  formatName?: string | null;
  formatDuration?: string | null;
  parsed?: Record<string, unknown> | null;
}

const KIND_META: Record<string, { label: string; tint: string; ink: string }> = {
  probe: { label: 'PROBE', tint: '#FF636922', ink: '#FF6369' },
  format: { label: 'FORMAT', tint: '#E8BC5A26', ink: '#E8BC5A' },
};

const bytesLabel = (bytes: number) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return sizeLabel(bytes) || `${bytes} B`;
};

const errorPreview = (text?: string | null) => {
  if (!text) return 'Unreadable';
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 140 ? `${line.slice(0, 137)}…` : line;
};

const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </svg>
);

const GRID = 'grid grid-cols-[18px_72px_minmax(0,1.4fr)_88px_minmax(0,1fr)_auto] items-center gap-3';

/** Confirms moving damaged files to the Recycle Bin / Trash and out of the library; lists any that failed. */
const DeleteDialog = ({
  files,
  trash,
  onClose,
  onDeleted,
}: {
  files: IMediaFile[];
  trash: string;
  onClose: () => void;
  onDeleted: (ids: string[]) => void;
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<IDeleteResult['failed']>([]);
  const total = files.reduce((sum, file) => sum + (file.size || 0), 0);
  const count = files.length === 1 ? 'this file' : `${files.length} files`;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await postJson<IDeleteResult>('/api/damaged/delete', { ids: files.map((file) => file.id) });
      if (result.removed.length) onDeleted(result.removed);
      if (!result.failed.length) {
        onClose();
        return;
      }
      setFailed(result.failed);
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6 sm:px-6">
      <div className="absolute inset-0" onClick={() => { if (!busy) onClose(); }} />
      <div role="dialog" aria-label="Delete files" className="relative flex max-h-full w-[min(520px,100%)] flex-col rounded-[14px] border border-line bg-surface-1 p-6 shadow-[0_32px_80px_#000000cc] sm:p-7">
        {failed.length ? (
          <>
            <h2 className="m-0 font-display text-[22px] font-bold">
              {failed.length === 1 ? '1 file' : `${failed.length} files`} couldn&apos;t be deleted
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-text-2">
              The rest were moved to the {trash}. These stay on disk and in the library:
            </p>
            <div className="mt-3 min-h-0 overflow-y-auto rounded-lg border border-line bg-bg">
              {failed.map((row, index) => (
                <div key={row.id} className="px-3 py-2" style={{ borderTop: index === 0 ? '0' : '1px solid #1F1F25' }}>
                  <div className="truncate text-[13px]" title={row.basename}>{row.basename}</div>
                  <div className="mt-0.5 text-xs text-danger">{row.error}</div>
                </div>
              ))}
            </div>
            <div className="mt-6 flex justify-end">
              <button type="button" className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3" onClick={onClose}>Close</button>
            </div>
          </>
        ) : (
          <>
            <h2 className="m-0 font-display text-[22px] font-bold">Delete {count}?</h2>
            <p className="mt-2 text-sm leading-relaxed text-text-2">
              {files.length === 1 ? 'It is' : 'They are'} moved to the {trash} ({bytesLabel(total)}) and removed from the library.
              Files on a drive without a {trash}, like a network share{trash === 'Recycle Bin' ? ' or USB drive' : ''}, are left alone.
            </p>
            <div className="mt-3 min-h-0 overflow-y-auto rounded-lg border border-line bg-bg">
              {files.map((file, index) => (
                <div key={file.id} className="flex items-center gap-3 px-3 py-2" style={{ borderTop: index === 0 ? '0' : '1px solid #1F1F25' }}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px]" title={file.basename}>{file.basename}</div>
                    <div className="truncate font-mono text-[11px] text-text-3" title={file.folder}>{file.folder}</div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-text-3">{bytesLabel(file.size)}</span>
                </div>
              ))}
            </div>
            {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3" onClick={onClose} disabled={busy}>Cancel</button>
              <button type="button" className="flex h-10 items-center rounded-lg bg-danger px-4 text-sm font-semibold text-white hover:brightness-110" onClick={() => { if (!busy) void run(); }}>
                <BusyLabel busy={busy} label={`Delete ${files.length === 1 ? 'file' : `${files.length} files`}`} busyLabel="Deleting…" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export const DamagedSection = ({
  running,
  progress,
  onCoverRetry,
  onChanged,
}: {
  running: boolean;
  progress: IScanProgress | null;
  onCoverRetry: () => void;
  onChanged: () => void;
}) => {
  const [files, setFiles] = useState<IMediaFile[]>([]);
  const [covers, setCovers] = useState(0);
  const [trash, setTrash] = useState('Recycle Bin');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reports, setReports] = useState<Record<string, IDiagnoseResult>>({});
  const [toast, setToast] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<IMediaFile[] | null>(null);
  const toastTimer = useRef(0);
  const wasRunning = useRef(false);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2600);
  }, []);

  const load = useCallback(() => {
    void getJson<IDamagedPayload>('/api/damaged').then((data) => {
      setFiles(data.files);
      setCovers(data.coverRetryCount);
      if (data.trash) setTrash(data.trash);
      const ids = new Set(data.files.map((file) => file.id));
      setSelected((prev) => prev.filter((id) => ids.has(id)));
    });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (progress?.running) wasRunning.current = true;
    else if (wasRunning.current) {
      wasRunning.current = false;
      load();
      if (progress?.message) flash(progress.message);
      onChanged();
    }
  }, [progress?.running, progress?.message, load, onChanged, flash]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files.filter((file) => (
      file.basename.toLowerCase().includes(q)
      || file.folder.toLowerCase().includes(q)
      || (file.damageError || '').toLowerCase().includes(q)
    ));
  }, [files, query]);

  const visibleSelected = visible.filter((file) => selected.includes(file.id)).length;
  const allSelected = visible.length > 0 && visibleSelected === visible.length;

  const toggleSel = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleAll = () => {
    const ids = visible.map((file) => file.id);
    setSelected((prev) => (allSelected ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };

  const deleted = (ids: string[]) => {
    setFiles((prev) => prev.filter((file) => !ids.includes(file.id)));
    setSelected((prev) => prev.filter((id) => !ids.includes(id)));
    setOpenId((current) => (current && ids.includes(current) ? null : current));
    flash(ids.length === 1 ? `Moved 1 file to the ${trash}` : `Moved ${ids.length} files to the ${trash}`);
    onChanged();
  };

  const diagnose = async (file: IMediaFile) => {
    setOpenId(file.id);
    setBusyId(file.id);
    try {
      const result = await postJson<IDiagnoseResult>(`/api/files/${file.id}/diagnose`);
      setReports((prev) => ({ ...prev, [file.id]: result }));
    } catch (err) {
      setReports((prev) => ({
        ...prev,
        [file.id]: {
          ok: false,
          exists: true,
          command: '',
          stdout: '',
          stderr: '',
          error: err instanceof Error ? err.message : 'Diagnose failed',
        },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const play = async (file: IMediaFile) => {
    try {
      await postJson(`/api/files/${file.id}/open`);
      flash(`Opening ${file.basename}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not open file');
    }
  };

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <p className="text-[14px] text-text-2">
            {files.length
              ? `${files.length} file${files.length === 1 ? '' : 's'} could not be read. Open one in Windows to check it, or run ffprobe on a row.`
              : 'Nothing looks damaged.'}
          </p>
          {running && progress?.message ? (
            <p className="mt-2 font-mono text-xs text-text-3">{progress.percent}% · {progress.message}</p>
          ) : null}
        </div>
        <button
          type="button"
          disabled={running || !covers}
          className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
          onClick={onCoverRetry}
        >
          ↻ Retry MusicBrainz{covers ? ` · ${covers}` : ''}
        </button>
      </div>

      {covers ? (
        <div className="mb-4 rounded-xl border border-line bg-surface-1 px-4 py-3 text-[13px] text-text-2">
          {covers} album{covers === 1 ? '' : 's'} had a temporary MusicBrainz/cover error. Permanent “no cover” misses are skipped. Retry when the service is back.
        </div>
      ) : null}

      <div className="mb-3 flex justify-end">
        <div className="flex h-[38px] min-w-[160px] w-full max-w-[280px] items-center gap-2 rounded-lg border border-line bg-surface-1 px-3">
          <span className="text-[13px] text-text-3">⌕</span>
          <input
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            value={query}
            placeholder="Filter by file, folder or error"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
        <div className={`${GRID} border-b border-line px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-text-3`}>
          <TickBox on={allSelected} partial={!allSelected && visibleSelected > 0} title="Select all" onClick={toggleAll} />
          <span>Kind</span>
          <span>File</span>
          <span>Size</span>
          <span>Error</span>
          <span />
        </div>

        {visible.map((file, index) => {
          const kind = KIND_META[file.damageKind || ''] || KIND_META.format;
          const open = openId === file.id;
          const report = reports[file.id];
          const diagnosing = busyId === file.id;
          return (
            <div key={file.id} style={{ borderTop: index === 0 ? '0' : '1px solid #2E2E36', background: open ? '#18181C' : 'transparent' }}>
              <div className={`${GRID} px-4 py-3`}>
                <TickBox on={selected.includes(file.id)} onClick={() => toggleSel(file.id)} />
                <span
                  className="justify-self-start rounded px-[7px] py-[3px] font-mono text-[10px] font-medium tracking-wide"
                  style={{ background: kind.tint, color: kind.ink }}
                >
                  {kind.label}
                </span>
                <button
                  type="button"
                  className="min-w-0 text-left"
                  title={`Open ${file.path || file.basename} in Windows`}
                  onClick={() => { void play(file); }}
                >
                  <div className="truncate text-[14px] font-medium leading-[normal] hover:text-accent">{file.basename}</div>
                  <div className="mt-1 truncate font-mono text-[11px] text-text-3" title={file.folder}>{file.folder}</div>
                </button>
                <span className="font-mono text-[12px] text-text-2">{bytesLabel(file.size)}</span>
                <span className="min-w-0 truncate text-[12px] text-text-2" title={file.damageError || ''}>
                  {errorPreview(file.damageError)}
                </span>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    className="flex h-8 items-center whitespace-nowrap rounded-md bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3"
                    onClick={() => { void play(file); }}
                  >
                    Play
                  </button>
                  <button
                    type="button"
                    disabled={diagnosing}
                    className="flex h-8 items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                    style={{ background: open ? 'transparent' : '#26262D', color: '#F2F0EB', border: `1px solid ${open ? '#2E2E36' : '#26262D'}` }}
                    onClick={() => { void diagnose(file); }}
                  >
                    <BusyLabel busy={diagnosing} label="Diagnose" busyLabel="Probing…" />
                  </button>
                  <button
                    type="button"
                    title="Delete file"
                    aria-label={`Delete ${file.basename}`}
                    className="flex h-8 w-8 items-center justify-center rounded-md text-text-3 hover:bg-[#FF636922] hover:text-danger"
                    onClick={() => setDeleting([file])}
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
              {open && report ? (
                <div className="flex flex-col gap-2 px-4 pb-5 pt-1">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span style={{ color: report.ok ? '#3DD68C' : '#FF6369' }}>{report.ok ? 'ffprobe succeeded' : 'ffprobe failed'}</span>
                    {report.formatName ? <span className="font-mono text-[11px] text-text-3">{report.formatName}</span> : null}
                    {report.formatDuration ? <span className="font-mono text-[11px] text-text-3">{report.formatDuration}s</span> : null}
                    {!report.exists ? <span className="text-danger">Missing on disk</span> : null}
                  </div>
                  {report.command ? (
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[11px] text-text-3">{report.command}</pre>
                  ) : null}
                  {(report.stderr || report.error) ? (
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-[#FF636933] bg-bg px-3 py-2 font-mono text-[11px] text-danger">
                      {report.stderr || report.error}
                    </pre>
                  ) : null}
                  {report.stdout ? (
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[11px] text-text-2">
                      {report.stdout}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}

        {!visible.length ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#3DD68C22] text-lg text-success">✓</div>
            <div className="font-display text-xl font-medium">{files.length ? 'No files to show' : 'No damaged files'}</div>
            <div className="text-sm text-text-2">
              {files.length ? 'Try a different filter.' : 'Unreadable files from a scan show up here.'}
            </div>
          </div>
        ) : null}
      </div>

      {selected.length ? (
        <div className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-line bg-surface-2 py-2 pl-[18px] pr-2 shadow-[0_16px_48px_#000000b3]">
          <span className="mr-2 whitespace-nowrap text-sm font-medium">{selected.length} selected</span>
          <button
            type="button"
            className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-danger px-3.5 text-[13px] font-semibold text-white hover:brightness-110"
            onClick={() => setDeleting(files.filter((file) => selected.includes(file.id)))}
          >
            <TrashIcon />
            Delete
          </button>
          <button
            type="button"
            className="flex h-9 items-center whitespace-nowrap rounded-lg px-3 text-[13px] text-text-2 hover:bg-surface-3 hover:text-text-1"
            onClick={() => setSelected([])}
          >
            Clear
          </button>
        </div>
      ) : null}

      {deleting?.length ? (
        <DeleteDialog files={deleting} trash={trash} onClose={() => setDeleting(null)} onDeleted={deleted} />
      ) : null}

      {toast ? (
        <div className="fixed bottom-6 left-6 z-40 flex items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
          <span className="text-success">✓</span>
          {toast}
        </div>
      ) : null}
    </section>
  );
};
