import { ReactNode, useEffect, useState } from 'react';
import { getJson } from '../api';
import { bytesLabel, channelLabel, codecLabel, hdrLabel, languageName, qualityFromHeight, runtimeLabel } from '../lib/format';

interface IFileInfo {
  id: string;
  path: string;
  folder: string;
  basename: string;
  library: { path: string; kind: string } | null;
  size: number;
  onDisk: { size: number; modifiedAt: string } | null;
  modifiedAt: string | null;
  addedAt: string | null;
  duration: number | null;
  container: string | null;
  bitrate: number | null;
  hdrKind: string;
  video: Array<{ codec: string | null; profile: string | null; width: number | null; height: number | null; frameRate: number | null; bitDepth: number | null; pixelFormat: string | null; bitrate: number | null }>;
  audio: Array<{ codec: string | null; profile: string | null; channels: number | null; channelLayout: string | null; language: string | null; title: string | null; bitrate: number | null; isDefault: boolean }>;
  subtitles: Array<{ codec: string | null; language: string | null; title: string | null; isDefault: boolean; forced: boolean }>;
  damage: string | null;
}

const dateLabel = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '—');

const bitrateLabel = (bits: number | null) => {
  if (!bits) return '';
  return bits >= 1_000_000 ? `${(bits / 1_000_000).toFixed(1)} Mb/s` : `${Math.round(bits / 1000)} kb/s`;
};

/** Subtitle codecs by what people call them. */
const SUB_CODECS: Record<string, string> = {
  subrip: 'SRT', ass: 'ASS', ssa: 'SSA', webvtt: 'WebVTT', mov_text: 'MP4 text',
  hdmv_pgs_subtitle: 'PGS', dvd_subtitle: 'VobSub', dvb_subtitle: 'DVB',
};

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 py-1.5">
    <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-3">{label}</div>
    <div className="min-w-0 break-words text-[13px] text-text-1">{children}</div>
  </div>
);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="border-t border-line pt-3">
    <div className="mb-1 text-[13px] font-semibold">{title}</div>
    {children}
  </div>
);

/**
 * "File info" for a movie: every version's location, size, dates, container and streams
 * (from the scan's ffprobe), plus whether the file is still on disk.
 */
export const FileInfoDialog = ({ id, title, onClose }: { id: string; title: string; onClose: () => void }) => {
  const [files, setFiles] = useState<IFileInfo[] | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    void getJson<IFileInfo[]>(`/api/movies/${id}/files`)
      .then(setFiles)
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load the file info'));
  }, [id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(text);
      window.setTimeout(() => setCopied(''), 1500);
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={onClose} />
      <div role="dialog" aria-label="File info" className="relative flex max-h-full w-[min(680px,100%)] flex-col rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]">
        <div className="flex items-start gap-4 px-7 pb-4 pt-6">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 font-display text-[22px] font-bold">File info</h2>
            <div className="mt-1 truncate text-sm text-text-2">{title}{files && files.length > 1 ? ` · ${files.length} versions` : ''}</div>
          </div>
          <button type="button" title="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-xl text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={onClose}>×</button>
        </div>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-7 pb-7">
          {!files && !error ? <p className="text-sm text-text-3">Loading…</p> : null}
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          {files && !files.length ? <p className="text-sm text-text-3">This movie has no files.</p> : null}
          {files?.map((file, index) => {
            const video = file.video[0];
            const quality = qualityFromHeight(video?.height);
            const hdr = hdrLabel(file.hdrKind);
            return (
              <div key={file.id} className="flex flex-col gap-3 rounded-xl border border-line bg-bg p-4">
                <div className="flex flex-wrap items-center gap-2">
                  {files.length > 1 ? <span className="font-mono text-[11px] text-text-3">VERSION {index + 1}</span> : null}
                  {quality ? <span className="rounded border border-[#4A4943] px-1.5 py-px font-mono text-[11px]">{quality}</span> : null}
                  {hdr ? <span className="rounded border border-[#4A4943] px-1.5 py-px font-mono text-[11px]">{hdr}</span> : null}
                  {!file.onDisk ? <span className="rounded bg-[#FF63691f] px-1.5 py-px font-mono text-[11px] text-danger">NOT ON DISK</span> : null}
                  {file.damage ? <span className="rounded bg-[#FF63691f] px-1.5 py-px font-mono text-[11px] text-danger" title={file.damage}>DAMAGED</span> : null}
                </div>
                <div>
                  <Row label="File">
                    <span className="font-mono text-[12px]">{file.basename}</span>
                  </Row>
                  <Row label="Location">
                    <span className="font-mono text-[12px]">{file.folder}</span>
                    <button type="button" className="ml-2 text-[12px] text-accent hover:text-accent-hover" onClick={() => copy(file.path)}>
                      {copied === file.path ? 'Copied' : 'Copy path'}
                    </button>
                  </Row>
                  {file.library ? <Row label="Library"><span className="font-mono text-[12px]">{file.library.path}</span></Row> : null}
                  <Row label="Size">
                    {bytesLabel(file.size)}
                    <span className="ml-2 font-mono text-[11px] text-text-3">{file.size.toLocaleString()} bytes</span>
                    {file.onDisk && file.onDisk.size !== file.size ? (
                      <span className="ml-2 text-[12px] text-accent">now {bytesLabel(file.onDisk.size)} on disk (changed since the last scan)</span>
                    ) : null}
                  </Row>
                  {file.duration ? <Row label="Duration">{runtimeLabel(Math.round(file.duration / 60))}</Row> : null}
                  <Row label="Container">
                    {file.container || '—'}
                    {file.bitrate ? <span className="ml-2 font-mono text-[11px] text-text-3">{bitrateLabel(file.bitrate)} overall</span> : null}
                  </Row>
                  <Row label="Modified">{dateLabel(file.modifiedAt)}</Row>
                  <Row label="Added">{dateLabel(file.addedAt)}</Row>
                  {file.damage ? <Row label="Problem"><span className="text-danger">{file.damage}</span></Row> : null}
                </div>
                {file.video.length ? (
                  <Section title="Video">
                    {file.video.map((row, at) => (
                      <Row key={at} label={file.video.length > 1 ? `Stream ${at + 1}` : 'Codec'}>
                        {[
                          [codecLabel(row.codec), row.profile].filter(Boolean).join(' '),
                          row.width && row.height ? `${row.width}×${row.height}` : '',
                          row.frameRate ? `${row.frameRate} fps` : '',
                          row.bitDepth ? `${row.bitDepth}-bit` : '',
                          row.pixelFormat || '',
                          bitrateLabel(row.bitrate),
                        ].filter(Boolean).join(' · ')}
                      </Row>
                    ))}
                  </Section>
                ) : null}
                {file.audio.length ? (
                  <Section title={`Audio · ${file.audio.length}`}>
                    {file.audio.map((row, at) => (
                      <Row key={at} label={languageName(row.language) || `Track ${at + 1}`}>
                        {[
                          [codecLabel(row.codec), row.profile && row.profile !== row.codec?.toUpperCase() ? row.profile : ''].filter(Boolean).join(' '),
                          channelLabel(row.channelLayout, row.channels),
                          bitrateLabel(row.bitrate),
                          row.title || '',
                        ].filter(Boolean).join(' · ')}
                        {row.isDefault ? <span className="ml-2 font-mono text-[10px] text-text-3">DEFAULT</span> : null}
                      </Row>
                    ))}
                  </Section>
                ) : null}
                {file.subtitles.length ? (
                  <Section title={`Subtitles · ${file.subtitles.length}`}>
                    {file.subtitles.map((row, at) => (
                      <Row key={at} label={languageName(row.language) || `Track ${at + 1}`}>
                        {[SUB_CODECS[row.codec || ''] || row.codec || '', row.title || ''].filter(Boolean).join(' · ')}
                        {row.forced ? <span className="ml-2 font-mono text-[10px] text-text-3">FORCED</span> : null}
                        {row.isDefault ? <span className="ml-2 font-mono text-[10px] text-text-3">DEFAULT</span> : null}
                      </Row>
                    ))}
                  </Section>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
