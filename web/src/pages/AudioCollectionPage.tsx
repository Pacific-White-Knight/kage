import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { deleteJson, getJson, postForm, putJson } from '../api';
import { hoursLabel } from '../components/AudioCard';
import { AudioCover } from '../components/AudioCover';
import { EqBars } from '../components/EqBars';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { AlbumDetailSkeleton } from '../components/Skeleton';
import { audioPlayDetail, audioResumePoint } from '../lib/audio-play';
import { dateLong, posterTone, timeLabel } from '../lib/format';
import { useAuth } from '../store/auth';
import { spokenCurrent, useSpoken } from '../store/spoken';
import { IAudioCollectionDetail, IAudioPart } from '../types';
import { BusyLabel } from '../components/BusyLabel';

const COVER_SOURCE: Record<string, string> = {
  folder: 'Cover from the folder',
  embedded: 'Cover from the audio files',
  openlibrary: 'Cover from Open Library',
  upload: 'Cover you uploaded',
};

const partMeta = (part: IAudioPart) => [
  part.airDate ? dateLong(part.airDate) : '',
  part.episodeNumber != null ? `Episode ${part.episodeNumber}` : '',
].filter(Boolean).join(' · ');

/** One collection of an Audio library: Continue, the parts in order with their progress, covers. */
export const AudioCollectionPage = () => {
  const { id = '' } = useParams();
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [detail, setDetail] = useState<IAudioCollectionDetail | null>(null);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const spokenId = useSpoken((s) => s.collection?.id);
  const current = useSpoken(spokenCurrent);
  const playing = useSpoken((s) => s.playing);
  const position = useSpoken((s) => s.position);
  const savedTick = useSpoken((s) => s.savedTick);
  const setPlaying = useSpoken((s) => s.setPlaying);
  const onThis = spokenId === id;

  const load = useCallback(() => getJson<IAudioCollectionDetail>(`/api/audio-library/collections/${id}`)
    .then((data) => { setDetail(data); setError(''); })
    .catch((err) => setError(err instanceof Error ? err.message : 'Could not load this collection')), [id]);

  useEffect(() => { void load(); }, [load, savedTick]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (error) {
    return (
      <PageShell>
        <div className="py-20 text-center text-sm text-text-2">{error}</div>
      </PageShell>
    );
  }
  if (!detail) return <PageShell><AlbumDetailSkeleton /></PageShell>;

  const { progress, parts } = detail;
  const resume = audioResumePoint(detail);
  const playLabel = onThis && playing
    ? 'Pause'
    : progress.finished ? 'Play again' : progress.started ? `Continue · ${resume.index + 1} of ${parts.length}` : 'Play';
  const subtitle = [detail.author, detail.groupTitle, detail.year ? String(detail.year) : ''].filter(Boolean).join(' · ');
  const stats = [
    parts.length === 1 ? '1 part' : `${parts.length} parts`,
    detail.duration ? hoursLabel(detail.duration) : '',
    progress.started && !progress.finished && progress.remaining ? `${hoursLabel(progress.remaining)} left` : '',
    progress.finished ? 'Finished' : '',
  ].filter(Boolean).join(' · ');

  const playMain = () => {
    if (onThis) {
      setPlaying(!playing);
      return;
    }
    audioPlayDetail(detail, progress.finished ? { index: 0, position: 0 } : undefined);
  };
  const playPart = (index: number) => {
    const part = parts[index];
    if (onThis && current?.id === part.id) {
      setPlaying(!playing);
      return;
    }
    // A part you stopped in resumes there; a played one starts over.
    const at = part.playback && !part.playback.watched ? part.playback.positionSeconds : 0;
    audioPlayDetail(detail, { index, position: at });
  };
  const partPlayed = async (part: IAudioPart, watched: boolean) => {
    await putJson('/api/watched', { itemKind: 'audio', itemId: part.id, watched });
    await load();
  };
  const allPlayed = async (played: boolean) => {
    setMenu(false);
    await putJson(`/api/audio-library/collections/${id}/played`, { played });
    await load();
  };
  const uploadCover = async (file?: File) => {
    if (!file) return;
    setCoverBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      await postForm(`/api/audio-library/collections/${id}/cover`, form);
      await load();
      setNotice('Cover updated');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not use that image');
    } finally {
      setCoverBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  const resetCover = async () => {
    setMenu(false);
    setCoverBusy(true);
    try {
      const result = await deleteJson<{ coverSource: string | null }>(`/api/audio-library/collections/${id}/cover`);
      await load();
      setNotice(result?.coverSource ? COVER_SOURCE[result.coverSource] || 'Cover found' : 'No cover found: showing the title instead');
    } finally {
      setCoverBusy(false);
    }
  };

  return (
    <PageShell>
      <div className="flex flex-col gap-10">
        <Link to="/audio" className="flex w-fit items-center gap-1.5 text-sm text-text-2 hover:text-text-1">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 5l-7 7 7 7" />
          </svg>
          Audio
        </Link>

        <div className="flex flex-wrap items-end gap-10">
          <div
            className={`group relative aspect-square w-[280px] max-w-full shrink-0 overflow-hidden rounded-[10px] shadow-[0_30px_70px_#000000b3] ${detail.coverUrl ? '' : 'art-edge'}`}
            style={{ background: detail.coverUrl ? '#141417' : posterTone(detail.title) }}
          >
            {detail.coverUrl ? <AudioCover src={detail.coverUrl} width={320} /> : (
              <span className="absolute inset-x-0 bottom-0 p-5 font-display text-[26px] font-bold leading-[1.05] text-white/80 [text-wrap:balance]">{detail.title}</span>
            )}
            {admin ? (
              <button
                type="button"
                disabled={coverBusy}
                className="absolute inset-x-3 bottom-3 flex h-10 items-center justify-center gap-2 rounded-lg bg-[#0B0B0Dd9] text-[13px] font-medium text-text-1 opacity-0 backdrop-blur transition-opacity hover:bg-[#0B0B0D] group-hover:opacity-100 disabled:opacity-100"
                onClick={() => fileInput.current?.click()}
              >
                <BusyLabel busy={coverBusy} label="Change cover…" busyLabel="Working…" />
              </button>
            ) : null}
            <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={(event) => { void uploadCover(event.target.files?.[0]); }} />
          </div>

          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
            <div className="flex flex-col gap-3">
              <span className="font-mono text-xs tracking-[0.08em] text-accent">AUDIO</span>
              <h1 className="font-display text-[clamp(34px,5vw,54px)] font-bold leading-none tracking-[-0.03em] [text-wrap:balance]">{detail.title}</h1>
              {subtitle ? <div className="text-[15px] font-semibold text-text-1">{subtitle}</div> : null}
              <div className="font-mono text-[13px] text-text-3">{stats}</div>
              {progress.started && !progress.finished ? (
                <div className="h-1 w-full max-w-[420px] overflow-hidden rounded-sm bg-surface-3">
                  <div className="h-full bg-accent" style={{ width: `${Math.max(2, (1 - progress.remaining / Math.max(1, detail.duration)) * 100)}%` }} />
                </div>
              ) : null}
            </div>
            <div className="relative flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!parts.length}
                className="flex h-12 items-center gap-2.5 rounded-lg bg-accent pl-5 pr-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
                onClick={playMain}
              >
                {onThis && playing ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
                )}
                {playLabel}
              </button>
              {progress.started && !progress.finished ? (
                <button
                  type="button"
                  className="flex h-12 items-center gap-2 rounded-lg bg-surface-2 px-5 text-[15px] font-medium hover:bg-surface-3"
                  onClick={() => audioPlayDetail(detail, { index: 0, position: 0 })}
                >
                  ↺ From the start
                </button>
              ) : null}
              <Menu open={menu} onClose={() => setMenu(false)}>
                <button
                  type="button"
                  title="More"
                  className="flex h-12 w-12 items-center justify-center rounded-lg text-xl tracking-widest hover:bg-surface-3"
                  style={{ background: menu ? '#26262D' : '#1C1C21' }}
                  onClick={() => setMenu((open) => !open)}
                >
                  ⋯
                </button>
                {menu ? (
                  <div className="absolute left-0 top-14 z-[6] w-[250px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                    {[
                      ...(progress.finished ? [] : [{ label: 'Mark all as played', run: () => { void allPlayed(true); } }]),
                      ...(progress.started ? [{ label: 'Mark all as unplayed', run: () => { void allPlayed(false); } }] : []),
                      ...(admin ? [
                        { label: 'Upload a cover…', run: () => { setMenu(false); fileInput.current?.click(); } },
                        {
                          label: detail.lookupCovers ? 'Find cover again (folder, files, Open Library)' : 'Find cover again (folder, files)',
                          run: () => { void resetCover(); },
                        },
                      ] : []),
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        className="flex min-h-9 w-full items-center rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-surface-3"
                        onClick={item.run}
                      >
                        {item.label}
                      </button>
                    ))}
                    {admin ? (
                      <div className="mt-1 border-t border-line px-2.5 pb-1 pt-2 font-mono text-[11px] leading-relaxed text-text-3">
                        {detail.coverSource ? COVER_SOURCE[detail.coverSource] || '' : 'No cover: showing the title'}
                        <div className="truncate" title={detail.folder}>{detail.folder}</div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </Menu>
              {notice ? <span className="text-[13px] text-text-2">{notice}</span> : null}
            </div>
          </div>
        </div>

        <div className="flex flex-col">
          <div className="grid grid-cols-[48px_minmax(0,1fr)_44px_88px] items-center gap-3 border-b border-surface-2 px-3 pb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">
            <span className="text-center">#</span>
            <span>Title</span>
            <span />
            <span className="text-right">Time</span>
          </div>
          {parts.map((part, index) => {
            const on = onThis && current?.id === part.id;
            const watched = Boolean(part.playback?.watched);
            const at = on ? position : part.playback && !watched ? part.playback.positionSeconds : 0;
            const length = part.duration || 0;
            const started = !watched && at >= 5 && length > 0;
            const meta = partMeta(part);
            return (
              <div
                key={part.id}
                className="grid min-h-14 cursor-pointer grid-cols-[48px_minmax(0,1fr)_44px_88px] items-center gap-3 rounded-lg px-3 py-1.5 hover:bg-surface-1"
                style={{ background: on ? '#141417' : undefined }}
                onClick={() => playPart(index)}
              >
                <span className="flex justify-center font-mono text-[13px] text-text-3">
                  {on ? <EqBars size={14} playing={playing} /> : index + 1}
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-[15px] font-medium" style={{ color: on ? '#E8BC5A' : watched ? '#85837D' : '#F2F0EB' }}>{part.title}</span>
                  {meta ? <span className="truncate text-[13px] text-text-3">{meta}</span> : null}
                  {started ? (
                    <span className="h-[3px] w-full max-w-[280px] overflow-hidden rounded-sm bg-surface-3">
                      <span className="block h-full bg-accent" style={{ width: `${Math.min(100, (at / length) * 100)}%` }} />
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  title={watched ? 'Played · mark as unplayed' : 'Mark as played'}
                  className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-surface-3"
                  style={{ color: watched ? '#E8BC5A' : '#4A4943' }}
                  onClick={(event) => { event.stopPropagation(); void partPlayed(part, !watched); }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8 12.5l2.7 2.7L16 9.8" />
                  </svg>
                </button>
                <span className="text-right font-mono text-[13px] text-text-3">
                  {started ? `${timeLabel(Math.max(0, length - at))} left` : length ? timeLabel(length) : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </PageShell>
  );
};
