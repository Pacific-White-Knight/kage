import { useEffect, useRef, useState } from 'react';
import { deleteJson, getJson, putJson } from '../api';

interface ICookiesStatus {
  set: boolean;
  signedIn: boolean;
  count: number;
  updatedAt: string | null;
  expiresAt: string | null;
}

const dateLabel = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Settings > Downloader: the YouTube session for music downloads (yt-dlp --cookies). The user
 * exports cookies.txt from their own browser and uploads it; the server keeps only its youtube.com
 * / google.com lines and never sends them back.
 */
export const YouTubeCookiesCard = () => {
  const [status, setStatus] = useState<ICookiesStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void getJson<ICookiesStatus>('/api/music-downloads/youtube-cookies').then(setStatus, () => setStatus(null));
  }, []);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const text = await file.text();
      setStatus(await putJson<ICookiesStatus>('/api/music-downloads/youtube-cookies', { text }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t read that file');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      setStatus(await deleteJson<ICookiesStatus>('/api/music-downloads/youtube-cookies'));
    } finally {
      setBusy(false);
    }
  };

  const on = Boolean(status?.set && status.signedIn);
  return (
    <>
      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">YouTube (music downloads)</div>
      <div className="flex flex-col gap-3.5 rounded-xl border border-line bg-surface-1 p-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-base font-semibold">YouTube account</span>
          <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-text-3">OPTIONAL</span>
          <span className={`ml-auto flex items-center gap-1.5 text-[13px] ${on ? 'text-success' : 'text-text-3'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: on ? '#3DD68C' : 'transparent', border: on ? '0' : '1.5px solid #4A4943' }} />
            {on ? 'Signed in' : 'Signed out'}
          </span>
        </div>
        <div className="text-[13px] text-text-3 [text-wrap:pretty]">
          Downloads work signed out. Your YouTube cookies let them get age-restricted tracks, run into fewer “not a bot” checks and, with Premium, use 256 kbps audio. They’re stored on the server and only sent to the YouTube downloader.
        </div>
        <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-[13px] text-text-2 [text-wrap:pretty]">
          <li>Load the <span className="text-text-1">Kage</span> extension in Chrome: chrome://extensions › Developer mode › Load unpacked › the <span className="font-mono text-xs text-text-1">kage-chrome</span> folder. In its details, turn on Allow in Incognito.</li>
          <li>Click it and sign in with this server’s address and an admin account.</li>
          <li>Open an Incognito window, sign in at youtube.com, click Kage › <span className="text-text-1">Send YouTube session to Kage</span>.</li>
          <li>Close the Incognito window without signing out of YouTube (signing out ends that session).</li>
        </ol>
        <div className="text-[13px] text-text-3">Or upload a cookies.txt (Netscape format) exported some other way.</div>
        {status?.set ? (
          <div className="font-mono text-xs text-text-2">
            {[
              status.signedIn ? 'Signed-in session' : 'Signed out',
              `${status.count} cookies`,
              status.updatedAt ? `added ${dateLabel(status.updatedAt)}` : '',
              status.expiresAt ? `expires ${dateLabel(status.expiresAt)}` : '',
            ].filter(Boolean).join(' · ')}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2.5">
          <input ref={fileRef} type="file" accept=".txt,text/plain" className="hidden" onChange={(event) => { void upload(event.target.files?.[0]); }} />
          <button
            type="button"
            disabled={busy}
            className="flex h-11 items-center whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-60"
            onClick={() => fileRef.current?.click()}
          >
            {busy ? 'Checking…' : status?.set ? 'Replace cookies.txt…' : 'Upload cookies.txt…'}
          </button>
          {status?.set ? (
            <button type="button" disabled={busy} className="flex h-11 items-center whitespace-nowrap rounded-lg border border-line px-4 text-sm font-medium hover:bg-surface-2" onClick={() => { void remove(); }}>
              Remove
            </button>
          ) : null}
        </div>
        {error ? <p className="m-0 text-[13px] text-[#FF6369]">{error}</p> : null}
      </div>
    </>
  );
};
