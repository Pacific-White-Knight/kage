import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getJson } from '../../api';
import { ILiveTvChannel, ILiveTvRecording, ILiveTvStorage } from '../../types';
import { ChannelLogo, CloseIcon } from './live-bits';
import { spanProgress, timeLabel } from './live-format';
import { IRecordMark, Recordings } from './useRecordings';

const RED = '#FF6369';

export const RecordIcon = ({ size = 10 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="currentColor" /></svg>
);

export const SeriesIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="8" width="14" height="12" rx="2" /><path d="M7 4h12a2 2 0 0 1 2 2v10" />
  </svg>
);

/** "REC" over the player while the channel's program is being recorded. */
export const RecBadge = () => (
  <span className="flex h-[22px] shrink-0 items-center gap-1.5 rounded bg-black/65 px-2 font-mono text-[11px] font-medium tracking-[0.06em]" style={{ color: RED }}>
    <span className="h-1.5 w-1.5 rounded-full bg-current" />REC
  </span>
);

const pill = (on: boolean) => ({
  background: on ? '#FF636914' : 'transparent',
  borderColor: on ? '#FF636966' : '#2E2E36',
});

/** Record / Record series, for the hero and a program's details. */
export const RecordButtons = ({ mark, live, canSeries, onRecord, onSeries, small }: {
  mark: IRecordMark;
  /** The program is on now (Record starts now; on, it reads "Recording"). */
  live: boolean;
  canSeries: boolean;
  onRecord: () => void;
  onSeries: () => void;
  small?: boolean;
}) => {
  // A finished part of an airing that's still on doesn't stop it being recorded again.
  const active = Boolean(mark.rec && (mark.rec.status === 'scheduled' || mark.rec.status === 'recording'));
  const label = active ? (mark.recording || live ? 'Recording' : 'Scheduled') : 'Record';
  const tip = active ? (mark.recording || live ? 'Stop recording (R)' : 'Cancel recording') : live ? 'Record this show (R)' : 'Record this show';
  const height = small ? 'h-8' : 'h-9';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        title={tip}
        className={`flex ${height} shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium text-text-1 ${small ? 'hover:!bg-surface-3' : 'hover:!bg-surface-2'}`}
        style={{ ...pill(active), outline: mark.conflict ? `1px solid ${RED}` : undefined }}
        onClick={onRecord}
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: RED }} />
        {label}
      </button>
      {canSeries ? (
        <button
          type="button"
          title={mark.series ? 'Stop recording this series' : 'Record every airing of this show on this channel'}
          className={`flex ${height} shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium text-text-1 ${small ? 'hover:!bg-surface-3' : 'hover:!bg-surface-2'}`}
          style={pill(Boolean(mark.series))}
          onClick={onSeries}
        >
          <span style={{ color: mark.series ? RED : '#A8A6A0' }}><SeriesIcon /></span>
          {mark.series ? 'Recording series' : 'Record series'}
        </button>
      ) : null}
    </div>
  );
};

/** "● Recordings 3": the way into the Recordings view, by the player (red count on a clash). */
export const RecordingsButton = ({ count, conflict, onClick, small }: { count: number; conflict: boolean; onClick: () => void; small?: boolean }) => (
  <button
    type="button"
    title="Recordings and schedule"
    className={`flex ${small ? 'h-8' : 'h-9'} shrink-0 items-center gap-2 whitespace-nowrap rounded-lg pl-3 pr-2.5 text-[13px] text-[#D6D3CC] hover:bg-surface-2 hover:text-text-1`}
    onClick={onClick}
  >
    <span className="h-2 w-2 rounded-full" style={{ background: RED }} />
    Recordings
    {count ? (
      <span
        className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] px-[5px] font-mono text-[11px]"
        style={{ background: conflict ? RED : '#26262D', color: conflict ? '#1A0506' : '#D6D3CC' }}
      >
        {count}
      </span>
    ) : null}
  </button>
);

/** "3 recordings overlap at 9:00 PM…", with a way to the Scheduled list. */
export const ConflictToast = ({ text, onReview, onClose }: { text: string; onReview: (() => void) | null; onClose: () => void }) => (
  <div className="fixed bottom-7 left-1/2 z-[45] flex w-max max-w-[min(600px,calc(100vw-48px))] -translate-x-1/2 items-center gap-3 rounded-[10px] border border-[#FF636966] bg-surface-2 py-2.5 pl-4 pr-2.5 text-[13px] leading-[1.4] text-text-1 shadow-[0_16px_40px_#00000099]">
    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: RED }} />
    <span className="min-w-0 flex-1" style={{ textWrap: 'pretty' }}>{text}</span>
    {onReview ? <button type="button" className="flex h-[30px] shrink-0 items-center rounded-md bg-surface-3 px-3 font-medium hover:bg-line" onClick={onReview}>Review</button> : null}
    <button type="button" title="Dismiss" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-2 hover:bg-surface-3 hover:text-text-1" onClick={onClose}><CloseIcon /></button>
  </div>
);

// ── Recordings view ─────────────────────────────────────────────────────────

const gb = (bytes: number) => (!bytes ? '0 GB' : bytes >= 1e12 ? `${(bytes / 1e12).toFixed(2)} TB` : bytes >= 1e9 ? `${Math.round(bytes / 1e9)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const durationLabel = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.max(1, minutes)} min`;
};
const dayLabel = (ms: number, now: number) => {
  const day = (t: number) => new Date(t).toDateString();
  if (day(ms) === day(now)) return `Today ${timeLabel(ms)}`;
  if (day(ms) === day(now + 86_400_000)) return `Tomorrow ${timeLabel(ms)}`;
  if (day(ms) === day(now - 86_400_000)) return `Yesterday ${timeLabel(ms)}`;
  return `${new Date(ms).toLocaleDateString([], { weekday: 'short' })} ${timeLabel(ms)}`;
};

/** A recording's picture: the guide's image (else a dark frame), with the channel's logo in the corner. */
const Thumb = ({ rec, channel, className, children, chip }: { rec: ILiveTvRecording; channel: ILiveTvChannel | undefined; className: string; children?: React.ReactNode; chip?: boolean }) => {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`relative overflow-hidden bg-[radial-gradient(70%_80%_at_60%_35%,#2a2a31_0%,#18181c_55%,#0f0f12_100%)] shadow-[inset_0_0_0_1px_#ffffff14] ${className}`}>
      {rec.image && !broken ? (
        <img src={rec.image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : null}
      <div className="absolute left-2 top-2">
        {channel ? <ChannelLogo channel={channel} size={chip ? 'chip' : 'tile'} /> : <span className="font-display text-[10px] font-bold text-text-3">{rec.channelName}</span>}
      </div>
      {children}
    </div>
  );
};

const SectionTitle = ({ children, count, note }: { children: React.ReactNode; count?: number; note?: React.ReactNode }) => (
  <div className="mb-3.5 flex flex-col gap-1">
    <div className="flex items-baseline gap-2.5">
      <span className="font-display text-xl font-bold tracking-[-0.01em]">{children}</span>
      {count != null ? <span className="font-mono text-xs text-text-3">{count}</span> : null}
    </div>
    {note ? <span className="text-[13px] text-text-3">{note}</span> : null}
  </div>
);

const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
);

/** A channel's logo for a row of the Scheduled tab. */
const RowLogo = ({ rec, channel }: { rec: ILiveTvRecording; channel: ILiveTvChannel | undefined }) => (
  channel ? <ChannelLogo channel={channel} size="tile" /> : <span className="w-16 shrink-0 truncate font-display text-[10px] font-bold text-text-3">{rec.channelName}</span>
);

const rowClass = 'flex min-h-[64px] items-center gap-4 border-t border-surface-2 py-2.5';
const outlineButton = 'flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg border border-line px-3 text-[13px] text-[#D6D3CC] hover:bg-surface-2 hover:text-text-1';

const StorageCard = ({ limit, active }: { limit: number; active: number }) => {
  const [storage, setStorage] = useState<ILiveTvStorage | null>(null);
  useEffect(() => {
    void getJson<ILiveTvStorage>('/api/livetv/recordings/storage').then(setStorage).catch(() => undefined);
  }, [active]);
  const used = storage?.total != null && storage.free != null ? storage.total - storage.free : null;
  const pct = (bytes: number) => (storage?.total ? `${(bytes / storage.total) * 100}%` : '0%');
  const line = (color: string, label: string, value: string, first = false) => (
    <div className={`flex h-9 items-center gap-2.5 text-[13px] text-[#D6D3CC] ${first ? '' : 'border-t border-surface-2'}`}>
      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: color, boxShadow: color === '#26262D' ? 'inset 0 0 0 1px #4A4943' : undefined }} />
      <span className="flex-1">{label}</span>
      <span className="font-mono text-xs text-text-2">{value}</span>
    </div>
  );
  return (
    <aside className="flex w-[300px] shrink-0 flex-col gap-[18px] rounded-xl border border-surface-2 bg-surface-1 p-5">
      <div className="flex flex-col gap-1.5">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Storage</span>
        {storage?.total && used != null ? (
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[32px] font-bold leading-none tracking-[-0.02em]">{gb(used).split(' ')[0]}</span>
            <span className="text-sm text-text-2">{gb(used).split(' ')[1]} of {gb(storage.total)} used</span>
          </div>
        ) : (
          <span className="text-[13px] text-text-2">{storage ? "The recordings drive can't be read." : 'Checking…'}</span>
        )}
      </div>
      {storage?.total && used != null && storage.free != null ? (
        <>
          <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-[5px] bg-surface-3">
            <div className="min-w-[4px] rounded-l-[5px]" style={{ width: pct(storage.recordings), background: RED }} />
            <div style={{ width: pct(Math.max(0, used - storage.recordings)), background: '#85837D' }} />
          </div>
          <div className="flex flex-col">
            {line(RED, 'Recordings', gb(storage.recordings), true)}
            {line('#85837D', 'Everything else', gb(Math.max(0, used - storage.recordings)))}
            {line('#26262D', 'Free', gb(storage.free))}
          </div>
        </>
      ) : null}
      <div className="flex flex-col gap-2 border-t border-surface-3 pt-3.5 text-xs leading-[1.45] text-text-3">
        {storage?.free != null ? <span>About {storage.hoursLeft} hours of HD recording left</span> : null}
        <span>Recording limit: {limit} at once · <Link to="/settings#livetv" className="text-text-2 underline-offset-2 hover:text-text-1 hover:underline">Change in Settings</Link></span>
      </div>
    </aside>
  );
};

/**
 * The Live page's Recordings view: what's recorded (recently, and what stayed in Recordings, to
 * play or delete) and what's coming up (recording now, scheduled, series), beside the drive.
 */
export const RecordingsView = ({ recordings, channels, now, tab, onTab, onWatch }: {
  recordings: Recordings;
  channels: Map<string, ILiveTvChannel>;
  now: number;
  tab: 'recorded' | 'scheduled';
  onTab: (tab: 'recorded' | 'scheduled') => void;
  onWatch: (channelId: string) => void;
}) => {
  const navigate = useNavigate();
  const { data } = recordings;
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const lists = useMemo(() => {
    const all = data?.recordings ?? [];
    const done = all.filter((rec) => rec.status === 'done').sort((a, b) => (b.recordedAt ?? b.start) - (a.recordedAt ?? a.start));
    return {
      done,
      // What stayed in Recordings (not moved into a library), and what couldn't be recorded.
      other: done.filter((rec) => !rec.movedKind),
      failed: all.filter((rec) => rec.status === 'failed'),
      now: all.filter((rec) => rec.status === 'recording'),
      scheduled: all.filter((rec) => rec.status === 'scheduled' && rec.stop > now).sort((a, b) => a.start - b.start),
    };
  }, [data, now]);
  if (!data) return <div className="px-10 py-10 text-sm text-text-3">Loading recordings…</div>;
  const upcoming = lists.now.length + lists.scheduled.length;
  const open = (rec: ILiveTvRecording) => {
    if (rec.link) navigate(rec.link.kind === 'movie' ? `/movies/${rec.link.id}` : `/tv/${rec.link.id}`);
    else if (rec.fileId) navigate(`/play/${rec.fileId}${rec.position > 8 ? `?start=${Math.floor(rec.position)}` : ''}`);
  };
  const dest = (rec: ILiveTvRecording) => (rec.movedKind === 'tv' ? 'In TV' : rec.movedKind === 'movie' ? 'In Movies' : 'Other');
  const subOf = (rec: ILiveTvRecording, withChannel = true) => [rec.subtitle, withChannel ? rec.channelName : null].filter(Boolean).join(' · ');
  const badge = 'absolute bottom-2.5 flex h-5 items-center rounded bg-black/70 px-1.5 text-[11px]';

  const tabButton = (value: 'recorded' | 'scheduled', label: string, count: number, warn: boolean) => (
    <button
      type="button"
      className="-mb-px flex h-11 items-center gap-2 text-[15px] font-medium hover:text-text-1"
      style={{ color: tab === value ? '#F2F0EB' : '#A8A6A0', boxShadow: `inset 0 -2px 0 ${tab === value ? '#E8BC5A' : 'transparent'}` }}
      onClick={() => onTab(value)}
    >
      {label}
      <span className="flex h-5 min-w-[20px] items-center justify-center rounded-[10px] px-1.5 font-mono text-[11px]" style={{ background: warn ? RED : '#26262D', color: warn ? '#1A0506' : '#D6D3CC' }}>{count}</span>
    </button>
  );

  const deleteButton = (rec: ILiveTvRecording, label: string) => (confirmDelete === rec.id ? (
    <span className="flex shrink-0 items-center gap-1">
      <button type="button" className="h-7 rounded-md px-2.5 text-xs font-medium" style={{ background: '#FF636926', color: RED }} onClick={() => { setConfirmDelete(null); void recordings.remove(rec.id); }}>
        {label}
      </button>
      <button type="button" className="h-7 rounded-md px-2 text-xs text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => setConfirmDelete(null)}>Keep</button>
    </span>
  ) : (
    <button
      type="button"
      title={rec.status === 'failed' ? 'Remove from this list' : 'Delete recording'}
      className="-mr-1.5 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-[#FF6369]"
      onClick={() => setConfirmDelete(rec.id)}
    >
      <TrashIcon />
    </button>
  ));

  return (
    <div className="flex max-w-[1560px] flex-wrap-reverse items-end gap-10 px-10 pb-14 pt-6">
      <div className="flex min-w-0 flex-[1_1_560px] flex-col gap-10">
        <div className="-mb-3 flex gap-6 border-b border-surface-2">
          {tabButton('recorded', 'Recorded', lists.done.length, false)}
          {tabButton('scheduled', 'Scheduled', upcoming, recordings.hasConflicts)}
        </div>

        {tab === 'recorded' ? (
          <>
            {lists.done.length ? (
              <section>
                <SectionTitle note={<>Shows and movies the Organize recordings task identifies are moved into <Link to="/tv" className="text-text-2 hover:text-text-1 hover:underline">TV</Link> and <Link to="/movies" className="text-text-2 hover:text-text-1 hover:underline">Movies</Link>.</>}>
                  Recently recorded
                </SectionTitle>
                <div className="grid gap-x-5 gap-y-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
                  {lists.done.slice(0, 6).map((rec) => (
                    <button key={rec.id} type="button" className="group flex min-w-0 flex-col gap-2.5 text-left" onClick={() => open(rec)} disabled={!rec.fileId && !rec.link}>
                      <Thumb chip rec={rec} channel={channels.get(rec.channelId)} className="aspect-video w-full rounded-lg group-hover:shadow-[inset_0_0_0_1px_#E8BC5A80]">
                        <span className={`${badge} left-2 font-medium text-text-1`}>{dest(rec)}</span>
                        <span className={`${badge} right-2 font-mono text-[#D6D3CC]`}>{durationLabel(rec.duration)}</span>
                        {rec.progress > 0 ? <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20"><div className="h-full bg-accent" style={{ width: `${rec.progress * 100}%` }} /></div> : null}
                      </Thumb>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{rec.title}</div>
                        <div className="mt-[3px] truncate text-xs text-text-3">{[rec.subtitle, dayLabel(rec.recordedAt ?? rec.start, now)].filter(Boolean).join(' · ')}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <section>
              <SectionTitle count={lists.other.length} note="Sports, news, specials and anything that didn't match a show or movie in your library.">Other recordings</SectionTitle>
              {lists.other.length ? (
                <div className="grid gap-x-5 gap-y-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
                  {lists.other.map((rec) => (
                    <div key={rec.id} className="flex min-w-0 flex-col gap-2.5">
                      <button type="button" title="Play recording" className="group block w-full text-left" onClick={() => open(rec)} disabled={!rec.fileId}>
                        <Thumb rec={rec} channel={channels.get(rec.channelId)} className="aspect-video w-full rounded-lg group-hover:shadow-[inset_0_0_0_1px_#E8BC5A80]">
                          <span className={`${badge} right-2 font-mono text-[#D6D3CC]`}>{durationLabel(rec.duration)}{rec.size ? ` · ${gb(rec.size)}` : ''}</span>
                          {rec.progress > 0 ? <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20"><div className="h-full bg-accent" style={{ width: `${rec.progress * 100}%` }} /></div> : null}
                        </Thumb>
                      </button>
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{rec.title}</div>
                          <div className="mt-[3px] truncate text-xs text-text-3">{[rec.subtitle, dayLabel(rec.recordedAt ?? rec.start, now)].filter(Boolean).join(' · ')}</div>
                        </div>
                        {deleteButton(rec, 'Delete file')}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="border-t border-surface-2 py-4 text-sm text-text-3">
                  Nothing here yet.
                </div>
              )}
            </section>

            {lists.failed.length ? (
              <section>
                <SectionTitle count={lists.failed.length}>Not recorded</SectionTitle>
                {lists.failed.map((rec) => (
                  <div key={rec.id} className={rowClass}>
                    <RowLogo rec={rec} channel={channels.get(rec.channelId)} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{rec.title}</div>
                      <div className="truncate text-xs text-text-3">{[subOf(rec), dayLabel(rec.start, now)].filter(Boolean).join(' · ')}</div>
                      <div className="truncate text-xs" style={{ color: RED }} title={rec.error ?? ''}>{rec.error}</div>
                    </div>
                    {deleteButton(rec, 'Remove')}
                  </div>
                ))}
              </section>
            ) : null}
          </>
        ) : (
          <>
            {lists.now.length ? (
              <section>
                <SectionTitle>Recording now</SectionTitle>
                {lists.now.map((rec) => (
                  <div key={rec.id} className={`${rowClass} flex-wrap`}>
                    <RowLogo rec={rec} channel={channels.get(rec.channelId)} />
                    <div className="min-w-0 flex-[1_1_220px]">
                      <div className="flex items-center gap-2 text-sm font-medium"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: RED }} /><span className="truncate">{rec.title}</span></div>
                      <div className="mt-0.5 truncate text-[13px] text-text-3">{subOf(rec)}</div>
                      {rec.error ? <div className="truncate text-xs text-text-3" title={rec.error}>{rec.error}</div> : null}
                    </div>
                    <div className="h-1 w-[120px] shrink-0 rounded-sm bg-surface-3"><div className="h-full rounded-sm" style={{ width: `${spanProgress(rec, now) * 100}%`, background: RED }} /></div>
                    <span className="w-[120px] whitespace-nowrap font-mono text-xs text-text-2">Until {timeLabel(rec.stop)}</span>
                    <div className="flex gap-2">
                      <button type="button" className={outlineButton} onClick={() => onWatch(rec.channelId)}>Watch</button>
                      <button type="button" className={`${outlineButton} !border-[#FF636966] !text-[#FF6369]`} onClick={() => { void recordings.cancel(rec.id); }}>Stop</button>
                    </div>
                  </div>
                ))}
              </section>
            ) : null}
            <section>
              <SectionTitle count={lists.scheduled.length}>Scheduled</SectionTitle>
              {recordings.hasConflicts && recordings.conflictMessage ? (
                <div className="mb-3 flex items-center gap-2.5 rounded-lg border border-[#FF636940] bg-[#FF636914] px-3.5 py-3 text-[13px] leading-[1.45]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: RED }} />
                  {recordings.conflictMessage}
                </div>
              ) : null}
              {lists.scheduled.length ? lists.scheduled.map((rec) => (
                <div key={rec.id} className="flex min-h-[60px] flex-wrap items-center gap-4 border-t border-surface-2 py-2">
                  <span className="w-[150px] shrink-0 whitespace-nowrap font-mono text-xs text-text-2">{dayLabel(rec.start, now)}</span>
                  <RowLogo rec={rec} channel={channels.get(rec.channelId)} />
                  <div className="min-w-0 flex-[1_1_220px]">
                    <div className="truncate text-sm font-medium">{rec.title}</div>
                    <div className="mt-0.5 truncate text-[13px] text-text-3">{subOf(rec)}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {rec.conflict ? <span className="flex h-[22px] items-center rounded px-2 font-mono text-[11px]" style={{ background: '#FF636914', color: RED }} title={`${rec.conflict.count} overlap at ${timeLabel(rec.conflict.at)}`}>Conflict</span> : null}
                    {rec.seriesId ? <span className="flex h-[22px] items-center rounded border border-line px-2 font-mono text-[11px] text-text-2">Series</span> : null}
                    <button type="button" className={outlineButton} title={rec.seriesId ? 'Skip this airing (the series keeps recording)' : 'Cancel this recording'} onClick={() => { void recordings.cancel(rec.id); }}>
                      {rec.seriesId ? 'Skip' : 'Cancel'}
                    </button>
                  </div>
                </div>
              )) : <div className="border-t border-surface-2 py-4 text-sm text-text-3">Nothing scheduled. Open a show in the guide and choose Record.</div>}
            </section>
            {data.series.length ? (
              <section>
                <SectionTitle>Series</SectionTitle>
                {data.series.map((rule) => {
                  const channel = channels.get(rule.channelId);
                  return (
                    <div key={rule.id} className="flex min-h-[60px] flex-wrap items-center gap-4 border-t border-surface-2 py-2">
                      {channel ? <ChannelLogo channel={channel} size="tile" /> : <span className="w-16 shrink-0 truncate font-display text-[10px] font-bold text-text-3">{rule.channelName}</span>}
                      <div className="min-w-0 flex-[1_1_220px]">
                        <div className="truncate text-sm font-medium">{rule.title}</div>
                        <div className="mt-0.5 truncate text-[13px] text-text-3">New episodes · {rule.channelName}</div>
                      </div>
                      <span className="whitespace-nowrap font-mono text-xs text-text-2">{rule.upcoming} upcoming</span>
                      <button type="button" className={outlineButton} onClick={() => { void recordings.seriesRemove(rule.id); }}>Stop series</button>
                    </div>
                  );
                })}
              </section>
            ) : null}
          </>
        )}
      </div>
      <StorageCard limit={data.limit} active={lists.now.length + lists.done.length} />
    </div>
  );
};
