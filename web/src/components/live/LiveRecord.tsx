import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="6" cy="8" r="3.2" fill="currentColor" stroke="none" />
    <path d="M10.5 4.2a4.8 4.8 0 0 1 0 7.6M12.8 2.4a7.6 7.6 0 0 1 0 11.2" strokeLinecap="round" />
  </svg>
);

/** "REC" over the player while the channel's program is being recorded. */
export const RecBadge = () => (
  <span className="flex h-[22px] shrink-0 items-center gap-1.5 rounded bg-black/55 px-2 font-mono text-[11px] font-medium tracking-[0.06em]" style={{ color: RED }}>
    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />REC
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
        className={`flex ${height} shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium text-text-1 hover:bg-surface-2`}
        style={{ ...pill(active), outline: mark.conflict ? `1px solid ${RED}` : undefined }}
        onClick={onRecord}
      >
        <span style={{ color: active ? RED : '#A8A6A0' }} className={mark.recording ? 'animate-pulse' : ''}><RecordIcon /></span>
        {label}
      </button>
      {canSeries ? (
        <button
          type="button"
          title={mark.series ? 'Stop recording this series' : 'Record every airing of this show on this channel'}
          className={`flex ${height} shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium text-text-1 hover:bg-surface-2`}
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

/** "3 recordings overlap at 9:00 PM…", with a way to the Scheduled list. */
export const ConflictToast = ({ text, onReview, onClose }: { text: string; onReview: (() => void) | null; onClose: () => void }) => (
  <div className="fixed bottom-6 left-1/2 z-[45] flex max-w-[620px] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#FF636966] bg-[#1A0D0E] py-2.5 pl-4 pr-2 text-[13px] text-text-1 shadow-[0_16px_40px_#000000b3]">
    <span style={{ color: RED }}><RecordIcon /></span>
    <span className="min-w-0">{text}</span>
    {onReview ? <button type="button" className="h-8 shrink-0 rounded-lg bg-white/[0.08] px-3 font-medium hover:bg-white/[0.14]" onClick={onReview}>Review</button> : null}
    <button type="button" title="Close" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-2 hover:bg-white/[0.08] hover:text-text-1" onClick={onClose}><CloseIcon /></button>
  </div>
);

// ── Recordings view ─────────────────────────────────────────────────────────

const gb = (bytes: number) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(2)} TB` : bytes >= 1e9 ? `${Math.round(bytes / 1e9)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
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

/** A recording's picture: the guide's image, else the channel's logo. */
const Thumb = ({ rec, channel, className }: { rec: ILiveTvRecording; channel: ILiveTvChannel | undefined; className: string }) => {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`relative flex items-center justify-center overflow-hidden bg-[radial-gradient(70%_80%_at_60%_35%,#2a2a31_0%,#18181c_55%,#0f0f12_100%)] ${className}`}>
      {rec.image && !broken ? (
        <img src={rec.image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : channel ? (
        <ChannelLogo channel={channel} size="hero" />
      ) : (
        <span className="font-display text-sm font-bold text-text-3">{rec.channelName}</span>
      )}
    </div>
  );
};

const SectionTitle = ({ children, count }: { children: React.ReactNode; count?: number }) => (
  <div className="mb-3 mt-7 flex items-baseline gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3 first:mt-0">
    {children}{count != null ? <span className="text-text-2">{count}</span> : null}
  </div>
);

const rowClass = 'flex min-h-[64px] items-center gap-4 border-t border-surface-2 py-2.5';
const smallButton = 'h-8 shrink-0 whitespace-nowrap rounded-lg px-3 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1';

const StorageCard = ({ limit, active }: { limit: number; active: number }) => {
  const [storage, setStorage] = useState<ILiveTvStorage | null>(null);
  useEffect(() => {
    void getJson<ILiveTvStorage>('/api/livetv/recordings/storage').then(setStorage).catch(() => undefined);
  }, [active]);
  const used = storage?.total != null && storage.free != null ? storage.total - storage.free : null;
  return (
    <div className="w-[300px] shrink-0 self-start rounded-xl border border-surface-2 bg-surface-1 p-5">
      <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Storage</div>
      {storage?.free != null ? (
        <>
          <div className="mt-2 font-display text-[28px] font-bold leading-none tracking-[-0.02em]">{gb(storage.free)}<span className="ml-1.5 text-sm font-normal text-text-2">free</span></div>
          <div className="mt-1.5 text-[13px] text-text-2">About {storage.hoursLeft} hours of HD recording left</div>
          {storage.total && used != null ? (
            <div className="mt-4 flex h-1.5 overflow-hidden rounded-sm bg-surface-3">
              <div className="h-full bg-[#4A4943]" style={{ width: `${((used - storage.recordings) / storage.total) * 100}%` }} />
              <div className="h-full" style={{ width: `${Math.max(storage.recordings ? 0.6 : 0, (storage.recordings / storage.total) * 100)}%`, background: RED }} />
            </div>
          ) : null}
          <div className="mt-3 flex flex-col gap-1.5 text-[13px]">
            <div className="flex justify-between"><span className="flex items-center gap-2 text-text-2"><span className="h-2 w-2 rounded-sm" style={{ background: RED }} />Recordings</span><span className="font-mono text-xs">{gb(storage.recordings)}</span></div>
            {used != null ? <div className="flex justify-between"><span className="flex items-center gap-2 text-text-2"><span className="h-2 w-2 rounded-sm bg-[#4A4943]" />Everything else</span><span className="font-mono text-xs">{gb(Math.max(0, used - storage.recordings))}</span></div> : null}
            {storage.total ? <div className="flex justify-between"><span className="text-text-3">Drive</span><span className="font-mono text-xs text-text-2">{gb(storage.total)}</span></div> : null}
          </div>
        </>
      ) : (
        <div className="mt-2 text-[13px] text-text-2">{storage ? "The recordings drive can't be read." : 'Checking…'}</div>
      )}
      <div className="my-4 h-px bg-line" />
      <div className="flex justify-between text-[13px]"><span className="text-text-2">Records at once</span><span>{limit}</span></div>
      {storage ? <div className="mt-2 break-all font-mono text-[11px] text-text-3" title="Change it in Settings → Live TV">{storage.dir}</div> : null}
    </div>
  );
};

/**
 * The Live page's Recordings tab: what's recorded (to play or delete) and what's coming up
 * (recording now, scheduled, series), beside the drive's free space.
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
    const finished = all.filter((rec) => rec.status === 'done' || rec.status === 'failed');
    return {
      finished,
      done: finished.filter((rec) => rec.status === 'done'),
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
  const where = (rec: ILiveTvRecording) => (rec.movedKind === 'tv' ? 'In TV' : rec.movedKind === 'movie' ? 'In Movies' : null);
  const subOf = (rec: ILiveTvRecording, withChannel = true) => [rec.subtitle, withChannel ? rec.channelName : null].filter(Boolean).join(' · ');

  const tabButton = (value: 'recorded' | 'scheduled', label: string, count: number, warn: boolean) => (
    <button
      type="button"
      className="relative flex h-10 items-center gap-2 text-sm font-medium"
      style={{ color: tab === value ? '#F2F0EB' : '#A8A6A0' }}
      onClick={() => onTab(value)}
    >
      {label}
      <span className="rounded-full px-1.5 font-mono text-[11px]" style={{ background: warn ? RED : '#26262D', color: warn ? '#1A0506' : '#D6D3CC' }}>{count}</span>
      <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-sm" style={{ background: tab === value ? '#E8BC5A' : 'transparent' }} />
    </button>
  );

  return (
    <div className="flex gap-10 px-10 pb-12 pt-2">
      <div className="min-w-0 flex-1">
        <div className="mb-6 flex gap-6 border-b border-surface-2">
          {tabButton('recorded', 'Recorded', lists.done.length, false)}
          {tabButton('scheduled', 'Scheduled', upcoming, recordings.hasConflicts)}
        </div>

        {tab === 'recorded' ? (
          lists.finished.length ? (
            <>
              {lists.done.length ? (
                <>
                  <SectionTitle>Recently recorded</SectionTitle>
                  <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
                    {lists.done.slice(0, 6).map((rec) => (
                      <button key={rec.id} type="button" className="group min-w-0 text-left" onClick={() => open(rec)} disabled={!rec.fileId && !rec.link}>
                        <div className="relative">
                          <Thumb rec={rec} channel={channels.get(rec.channelId)} className="aspect-video rounded-lg outline outline-1 -outline-offset-1 outline-white/[0.06] group-hover:outline-white/25" />
                          {where(rec) ? <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-text-1">{where(rec)}</span> : null}
                          <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-text-1">{durationLabel(rec.duration)}</span>
                          {rec.progress > 0 ? <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20"><div className="h-full bg-accent" style={{ width: `${rec.progress * 100}%` }} /></div> : null}
                        </div>
                        <div className="mt-2 truncate text-sm font-medium">{rec.title}</div>
                        <div className="truncate text-xs text-text-3">{[rec.subtitle, dayLabel(rec.recordedAt ?? rec.start, now)].filter(Boolean).join(' · ')}</div>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              <SectionTitle count={lists.finished.length}>All recordings</SectionTitle>
              {lists.finished.map((rec) => (
                <div key={rec.id} className={rowClass}>
                  <Thumb rec={rec} channel={channels.get(rec.channelId)} className="h-[54px] w-24 shrink-0 rounded-md" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{rec.title}</div>
                    <div className="truncate text-xs text-text-3">{[subOf(rec), dayLabel(rec.recordedAt ?? rec.start, now)].filter(Boolean).join(' · ')}</div>
                    {rec.status === 'failed' ? <div className="truncate text-xs" style={{ color: RED }} title={rec.error ?? ''}>Not recorded: {rec.error}</div> : null}
                  </div>
                  {rec.status === 'done' ? <span className="shrink-0 font-mono text-xs text-text-3">{durationLabel(rec.duration)}{rec.size ? ` · ${gb(rec.size)}` : ''}</span> : null}
                  {where(rec) ? <span className="shrink-0 rounded border border-[#4A4943] px-1.5 py-px font-mono text-[11px] text-text-2">{where(rec)}</span> : null}
                  {rec.status === 'done' && (rec.fileId || rec.link) ? (
                    <button type="button" className="h-8 shrink-0 rounded-lg bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3" onClick={() => open(rec)}>{rec.link ? 'Open' : '▶ Play'}</button>
                  ) : null}
                  {confirmDelete === rec.id ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <button type="button" className="h-8 rounded-lg px-3 text-[13px] font-medium" style={{ background: '#FF636926', color: RED }} onClick={() => { setConfirmDelete(null); void recordings.remove(rec.id); }}>
                        {rec.movedKind || rec.status === 'failed' ? 'Remove' : 'Delete file'}
                      </button>
                      <button type="button" className={smallButton} onClick={() => setConfirmDelete(null)}>Keep</button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={smallButton}
                      title={rec.movedKind ? 'Removes it from this list (the file stays in your library)' : rec.status === 'failed' ? 'Removes it from this list' : 'Deletes the recording from the drive'}
                      onClick={() => setConfirmDelete(rec.id)}
                    >
                      {rec.movedKind || rec.status === 'failed' ? 'Remove' : 'Delete'}
                    </button>
                  )}
                </div>
              ))}
            </>
          ) : (
            <p className="m-0 max-w-[520px] text-sm text-text-2">Nothing recorded yet. Pick a show in the guide and press Record (or R while it&apos;s on) to keep it.</p>
          )
        ) : (
          <>
            {recordings.hasConflicts ? (
              <div className="mb-5 flex items-center gap-3 rounded-lg border border-[#FF636966] bg-[#FF636914] px-4 py-3 text-[13px]">
                <span style={{ color: RED }}><RecordIcon /></span>
                More recordings overlap than can record at once ({data.limit}). Cancel or skip the ones outlined in red, or raise the limit in Settings → Live TV.
              </div>
            ) : null}
            {lists.now.length ? (
              <>
                <SectionTitle count={lists.now.length}>Recording now</SectionTitle>
                {lists.now.map((rec) => (
                  <div key={rec.id} className={rowClass}>
                    <Thumb rec={rec} channel={channels.get(rec.channelId)} className="h-[54px] w-24 shrink-0 rounded-md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 truncate text-sm font-medium"><span className="animate-pulse" style={{ color: RED }}><RecordIcon size={8} /></span>{rec.title}</div>
                      <div className="truncate text-xs text-text-3">{[subOf(rec), `Until ${timeLabel(rec.stop)}`].filter(Boolean).join(' · ')}</div>
                      <div className="mt-1.5 h-1 w-full max-w-[320px] rounded-sm bg-surface-3"><div className="h-full rounded-sm" style={{ width: `${spanProgress(rec, now) * 100}%`, background: RED }} /></div>
                      {rec.error ? <div className="truncate text-xs text-text-3" title={rec.error}>{rec.error}</div> : null}
                    </div>
                    <button type="button" className="h-8 shrink-0 rounded-lg bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3" onClick={() => onWatch(rec.channelId)}>Watch</button>
                    <button type="button" className={smallButton} onClick={() => { void recordings.cancel(rec.id); }}>Stop</button>
                  </div>
                ))}
              </>
            ) : null}
            <SectionTitle count={lists.scheduled.length}>Scheduled</SectionTitle>
            {lists.scheduled.length ? lists.scheduled.map((rec) => (
              <div key={rec.id} className={rowClass} style={rec.conflict ? { boxShadow: `inset 3px 0 0 ${RED}` } : undefined}>
                <div className="w-[140px] shrink-0 pl-3 font-mono text-xs" style={{ color: rec.conflict ? RED : '#A8A6A0' }}>{dayLabel(rec.start, now)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 truncate text-sm font-medium">
                    {rec.title}
                    {rec.seriesId ? <span className="shrink-0 text-text-3" title="Part of a series recording"><SeriesIcon size={12} /></span> : null}
                  </div>
                  <div className="truncate text-xs text-text-3">{subOf(rec)}</div>
                  {rec.conflict ? <div className="text-xs" style={{ color: RED }}>{rec.conflict.count} overlap at {timeLabel(rec.conflict.at)}</div> : null}
                </div>
                <button type="button" className={smallButton} title={rec.seriesId ? 'Skip this airing (the series keeps recording)' : 'Cancel this recording'} onClick={() => { void recordings.cancel(rec.id); }}>
                  {rec.seriesId ? 'Skip' : 'Cancel'}
                </button>
              </div>
            )) : <p className="m-0 text-sm text-text-2">Nothing scheduled.</p>}
            {data.series.length ? (
              <>
                <SectionTitle count={data.series.length}>Series</SectionTitle>
                {data.series.map((rule) => (
                  <div key={rule.id} className={rowClass}>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2" style={{ color: RED }}><SeriesIcon /></span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{rule.title}</div>
                      <div className="truncate text-xs text-text-3">Every airing · {rule.channelName}</div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-text-3">{rule.upcoming} upcoming</span>
                    <button type="button" className={smallButton} onClick={() => { void recordings.seriesRemove(rule.id); }}>Stop series</button>
                  </div>
                ))}
              </>
            ) : null}
          </>
        )}
      </div>
      <StorageCard limit={data.limit} active={lists.now.length + lists.done.length} />
    </div>
  );
};
