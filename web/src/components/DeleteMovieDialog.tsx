import { useEffect, useState } from 'react';
import { getJson, postJson } from '../api';
import { bytesLabel } from '../lib/format';
import { BusyLabel } from './BusyLabel';

interface IDeletePlan {
  title: string;
  year: number | null;
  items: Array<{
    path: string;
    kind: 'folder' | 'file';
    bytes: number;
    fileCount: number;
    /** Folders: the files inside (the server lists up to 300), and how many aren't the movie's. */
    contents?: Array<{ name: string; bytes: number; role: 'video' | 'extra' | 'other' }>;
    otherCount?: number;
  }>;
  missing: string[];
  totalBytes: number;
  /** Where the server moves deleted files: "Recycle Bin" (Windows) or "Trash". */
  trash?: string;
}

export interface IDeleteResult {
  /** The movie is gone from the library (every file of it was deleted). */
  removed: boolean;
  failed: Array<{ path: string; error: string }>;
}

/**
 * "Delete from disk": lists exactly what the server will move to its Recycle Bin / Trash (the movie's own
 * folder, or its files and their subtitles / .nfo / artwork), then deletes it and the movie.
 */
export const DeleteMovieDialog = ({ id, title, onClose, onDone }: {
  id: string;
  title: string;
  onClose: () => void;
  onDone: (result: IDeleteResult) => void;
}) => {
  const [plan, setPlan] = useState<IDeletePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void getJson<IDeletePlan>(`/api/movies/${id}/delete-plan`)
      .then(setPlan)
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not list the files'));
  }, [id]);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await postJson<IDeleteResult>(`/api/movies/${id}/delete`);
      if (result.failed.length) {
        setError(result.failed.map((row) => `${row.path}: ${row.error}`).join('\n'));
        setBusy(false);
        if (result.removed) onDone(result);
        return;
      }
      onDone(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete');
      setBusy(false);
    }
  };

  const nothing = plan !== null && !plan.items.length;
  // Files in a folder about to go that aren't the movie's video, subtitles, .nfo or artwork.
  const others = plan ? plan.items.reduce((sum, item) => sum + (item.otherCount || 0), 0) : 0;
  const trash = plan?.trash || 'Recycle Bin';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={() => { if (!busy) onClose(); }} />
      <div role="dialog" aria-label="Delete from disk" className="relative w-[min(640px,100%)] rounded-[14px] border border-line bg-surface-1 p-7 shadow-[0_32px_80px_#000000cc]">
        <h2 className="m-0 font-display text-[22px] font-bold">Delete {title} from disk?</h2>
        <p className="mt-2 text-sm leading-relaxed text-text-2">
          {nothing
            ? 'Its files are already gone from disk. It will be removed from the library, with its watch history.'
            : `This moves the following to the ${trash} on the server and removes the movie from the library for everyone, with its watch history.`}
        </p>
        {plan === null && !error ? <p className="mt-4 text-sm text-text-3">Listing files…</p> : null}
        {others ? (
          <div className="mt-4 rounded-lg border border-[#E8BC5A66] bg-[#E8BC5A14] px-3.5 py-2.5 text-[13px] leading-relaxed text-text-1">
            {others === 1 ? '1 file' : `${others} files`} in the folder{plan && plan.items.filter((item) => item.otherCount).length > 1 ? 's' : ''} below {others === 1 ? "isn't" : "aren't"} the
            movie&apos;s video, subtitles or artwork (marked <span className="font-mono text-[11px] text-accent">OTHER</span>). {others === 1 ? 'It goes' : 'They go'} to the
            {trash} too: check the list before deleting.
          </div>
        ) : null}
        {plan && plan.items.length ? (
          <>
            <ul className="mt-4 flex max-h-[min(360px,45vh)] flex-col gap-1 overflow-y-auto rounded-lg border border-line bg-bg p-2">
              {plan.items.map((item) => (
                <li key={item.path} className="rounded-md px-2 py-1.5">
                  <div className="flex items-baseline gap-3">
                    <span className="w-12 shrink-0 font-mono text-[10px] uppercase tracking-[0.08em] text-text-3">{item.kind}</span>
                    <span className="min-w-0 flex-1 break-all font-mono text-[12px] text-text-1">{item.path}</span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-text-3">
                      {item.kind === 'folder' ? `${item.fileCount} file${item.fileCount === 1 ? '' : 's'} · ` : ''}{bytesLabel(item.bytes)}
                    </span>
                  </div>
                  {item.contents?.length ? (
                    <ul className="ml-[60px] mt-1.5 flex flex-col gap-0.5 border-l border-line pl-3">
                      {item.contents.map((file) => (
                        <li key={file.name} className="flex items-baseline gap-3">
                          <span className={`min-w-0 flex-1 break-all font-mono text-[12px] ${file.role === 'other' ? 'text-accent' : 'text-text-2'}`}>{file.name}</span>
                          <span className={`shrink-0 font-mono text-[10px] tracking-[0.06em] ${file.role === 'other' ? 'text-accent' : 'text-text-3'}`}>
                            {file.role.toUpperCase()}
                          </span>
                          <span className="w-[72px] shrink-0 whitespace-nowrap text-right font-mono text-[11px] text-text-3">{bytesLabel(file.bytes)}</span>
                        </li>
                      ))}
                      {item.fileCount > item.contents.length ? (
                        <li className="font-mono text-[11px] text-text-3">…and {item.fileCount - item.contents.length} more file(s)</li>
                      ) : null}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-right font-mono text-[11px] text-text-3">Total {bytesLabel(plan.totalBytes)}</p>
          </>
        ) : null}
        {error ? <p className="mt-3 whitespace-pre-line text-[13px] text-danger">{error}</p> : null}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            type="button"
            className="flex h-10 items-center rounded-lg bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
            onClick={() => { void run(); }}
            disabled={busy || plan === null}
          >
            <BusyLabel busy={busy} label={nothing ? 'Remove from library' : 'Delete from disk'} busyLabel="Deleting…" />
          </button>
        </div>
      </div>
    </div>
  );
};
