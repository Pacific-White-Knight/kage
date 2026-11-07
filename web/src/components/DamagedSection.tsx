import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getJson, postJson } from '../api';
import { sizeLabel } from '../lib/format';
import { IMediaFile, IScanProgress } from '../types';

interface IDamagedPayload {
  files: IMediaFile[];
  coverRetryCount: number;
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
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reports, setReports] = useState<Record<string, IDiagnoseResult>>({});
  const [toast, setToast] = useState('');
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
          <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Damaged files</h2>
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
        <div className="flex h-[38px] min-w-[160px] w-full max-w-[280px] items-center gap-2 rounded-lg border border-line bg-surface-1 px-3 focus-within:border-accent">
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
        <div className="grid grid-cols-[72px_minmax(0,1.4fr)_88px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-text-3">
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
              <div className="grid grid-cols-[72px_minmax(0,1.4fr)_88px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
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
                    {diagnosing ? 'Probing…' : 'Diagnose'}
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

      {toast ? (
        <div className="fixed bottom-6 left-6 z-40 flex items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
          <span className="text-success">✓</span>
          {toast}
        </div>
      ) : null}
    </section>
  );
};
