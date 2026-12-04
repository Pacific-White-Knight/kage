import { Fragment, ReactNode, useEffect, useState } from 'react';
import { getJson, postJson } from '../api';
import { useAuth } from '../store/auth';
import { IReleaseNote } from '../store/server-update';

/** **bold**, *italic* and `code` in a line of a note. */
const inline = (text: string): ReactNode[] => text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g).map((part, i) => {
  if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i} className="font-semibold text-text-1">{part.slice(2, -2)}</strong>;
  if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
  if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={i} className="rounded bg-surface-3 px-1 font-mono text-[12px]">{part.slice(1, -1)}</code>;
  return <Fragment key={i}>{part}</Fragment>;
});

/** A note's body: paragraphs and "- " lists (release-notes/README.md). */
export const NoteBody = ({ body }: { body: string }) => {
  const blocks = body.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-2 text-[14px] leading-relaxed text-text-2">
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={i} className="m-0 flex list-disc flex-col gap-1 pl-5">
              {lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ''))}</li>)}
            </ul>
          );
        }
        return <p key={i} className="m-0">{inline(lines.join(' '))}</p>;
      })}
    </div>
  );
};

const dateLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

/** Notes, newest first; `grouped`: under the version (or date) they came in. */
export const NotesList = ({ notes, grouped }: { notes: IReleaseNote[]; grouped?: boolean }) => {
  let heading = '';
  // Under versions only when the server knows them (installs from a release).
  const byVersion = grouped && notes.some((n) => n.version);
  return (
    <div className="flex flex-col gap-5">
      {notes.map((note) => {
        const group = byVersion ? (note.version ? `Kage Server ${note.version}` : 'Earlier') : '';
        const show = byVersion && group !== heading;
        heading = group;
        return (
          <Fragment key={note.id}>
            {show ? <div className="-mb-2 border-b border-line pb-1.5 font-mono text-[11px] tracking-[0.08em] text-text-3">{group.toUpperCase()}</div> : null}
            <article className="flex flex-col gap-1.5">
              <div className="flex items-baseline gap-3">
                <h3 className="m-0 min-w-0 flex-1 text-[15px] font-semibold text-text-1">{note.title}</h3>
                <span className="shrink-0 font-mono text-[11px] text-text-3">{dateLabel(note.date)}</span>
              </div>
              {note.body ? <NoteBody body={note.body} /> : null}
            </article>
          </Fragment>
        );
      })}
    </div>
  );
};

export const ReleaseNotesDialog = ({ title, subtitle, onClose, children, action }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  action?: string;
}) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={onClose} />
      <div role="dialog" aria-label={title} className="relative flex max-h-full w-[min(600px,100%)] flex-col rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]">
        <div className="flex items-start gap-4 px-7 pb-4 pt-6">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 font-display text-[22px] font-bold">{title}</h2>
            {subtitle ? <div className="mt-1 text-sm text-text-2">{subtitle}</div> : null}
          </div>
          <button type="button" title="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-xl text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={onClose}>×</button>
        </div>
        <div className="min-h-0 overflow-y-auto px-7 pb-6">{children}</div>
        {action ? (
          <div className="flex justify-end border-t border-line px-7 py-4">
            <button type="button" className="flex h-10 items-center rounded-lg bg-accent px-5 text-sm font-medium text-accent-on hover:bg-accent-hover" onClick={onClose}>{action}</button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

/**
 * "What's new": once per user after an update brings release notes, the notes they haven't seen.
 * Not over a playing video (Layout leaves it out there); it waits until they're back.
 */
export const WhatsNew = () => {
  const userId = useAuth((s) => s.user?.id);
  const [data, setData] = useState<{ version: string | null; notes: IReleaseNote[] } | null>(null);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    // A moment after the page settles, out of the way of loading it.
    const timer = window.setTimeout(() => {
      void getJson<{ version: string | null; notes: IReleaseNote[] }>('/api/updates/notes').then(
        (d) => { if (live && d.notes.length) setData(d); },
        () => undefined, // an older server without release notes
      );
    }, 1500);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [userId]);

  if (!data) return null;
  const close = () => {
    void postJson('/api/updates/notes/seen', { ids: data.notes.map((n) => n.id) }).catch(() => undefined);
    setData(null);
  };
  return (
    <ReleaseNotesDialog
      title="What’s new in Kage"
      subtitle={data.version ? `Kage Server ${data.version}` : undefined}
      onClose={close}
      action="Got it"
    >
      <NotesList notes={data.notes} />
    </ReleaseNotesDialog>
  );
};

/** Settings: every release note this server has. */
export const ReleaseNotesHistory = ({ onClose }: { onClose: () => void }) => {
  const [notes, setNotes] = useState<IReleaseNote[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void getJson<{ notes: IReleaseNote[] }>('/api/updates/notes/history').then(
      (d) => setNotes(d.notes),
      (err) => setError(err instanceof Error ? err.message : 'Couldn’t load the release notes'),
    );
  }, []);
  return (
    <ReleaseNotesDialog title="Release notes" subtitle="Everything that’s changed, newest first" onClose={onClose}>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!notes && !error ? <p className="text-sm text-text-3">Loading…</p> : null}
      {notes && !notes.length ? <p className="text-sm text-text-3">No release notes yet.</p> : null}
      {notes?.length ? <NotesList notes={notes} grouped /> : null}
    </ReleaseNotesDialog>
  );
};
