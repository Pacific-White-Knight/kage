import { useState } from 'react';
import { postJson, sendJson } from '../api';
import { musicDownloadsRefresh, useMusicDownloads, useMusicDownloadsFeed } from '../store/music-downloads';
import { posterTone, timeLabel } from '../lib/format';
import { IMusicDownloadGroup, IMusicDownloadPause, IMusicDownloads } from '../types';

const STATUS: Record<IMusicDownloadGroup['items'][number]['status'], [string, string]> = {
  queued: ['Waiting', '#85837D'],
  searching: ['Finding on YouTube…', '#E8BC5A'],
  downloading: ['Downloading…', '#E8BC5A'],
  done: ['✓', '#3DD68C'],
  failed: ['Failed', '#FF6369'],
};

const GroupCard = ({ group, onChange }: { group: IMusicDownloadGroup; onChange: () => void }) => {
  const [open, setOpen] = useState(group.pending > 0 || group.failed > 0);
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); onChange(); } finally { setBusy(false); }
  };
  const pct = group.total ? Math.round((group.done / group.total) * 100) : 0;
  const state = group.pending
    ? `${group.done} of ${group.total}${group.active ? ' · downloading' : ' · waiting'}`
    : group.failed
      ? `${group.done} of ${group.total} · ${group.failed} failed`
      : `${group.total} tracks · done`;
  const id = encodeURIComponent(group.groupId);

  return (
    <section className="rounded-xl border border-line bg-surface-1">
      <div className="flex flex-wrap items-center gap-4 p-4">
        <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md outline outline-1 -outline-offset-1 outline-white/10" style={{ background: posterTone(group.title) }}>
          {group.coverUrl ? <img src={group.coverUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" /> : null}
        </div>
        <button type="button" className="min-w-0 flex-[1_1_260px] text-left" onClick={() => setOpen((v) => !v)}>
          <div className="truncate text-[15px] font-semibold">{group.title}</div>
          <div className="mt-0.5 truncate text-[13px] text-text-2">{group.artist}</div>
          <div className="mt-1 truncate font-mono text-[11px] text-text-3" title={group.folder}>{group.folder}</div>
        </button>
        <div className="flex min-w-[180px] flex-col gap-1.5">
          <span className="font-mono text-xs" style={{ color: group.failed && !group.pending ? '#FF6369' : '#A8A6A0' }}>{state}</span>
          <div className="h-1.5 overflow-hidden rounded bg-surface-3">
            <div className="h-full rounded bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="flex gap-2">
          {group.failed && !group.pending ? (
            <button type="button" disabled={busy} className="h-8 rounded-full border border-line px-3 text-[13px] text-text-1 hover:border-[#4A4943]" onClick={() => { void act(() => postJson(`/api/music-downloads/groups/${id}/retry`)); }}>
              Retry failed
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            title={group.pending ? 'Stop: drops the tracks still waiting (downloaded ones stay)' : 'Remove from this list (files stay in your library)'}
            className="h-8 rounded-full border border-line px-3 text-[13px] text-text-2 hover:border-[#4A4943] hover:text-text-1"
            onClick={() => { void act(() => sendJson(`/api/music-downloads/groups/${id}`, 'DELETE')); }}
          >
            {group.pending ? 'Stop' : 'Clear'}
          </button>
        </div>
      </div>
      {open ? (
        <div className="flex flex-col border-t border-line px-4 py-2">
          {group.items.map((item) => {
            const [label, color] = STATUS[item.status];
            return (
              <div key={item.id} className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 py-1.5 text-sm">
                <span className="text-right font-mono text-xs text-text-3">{item.discNumber > 1 ? `${item.discNumber}-` : ''}{item.trackNumber}</span>
                <div className="min-w-0">
                  <div className="truncate">{item.title}{item.artist !== group.artist ? <span className="text-text-3"> · {item.artist}</span> : null}</div>
                  {item.error && item.status === 'failed' ? <div className="truncate text-xs text-[#FF6369]" title={item.error}>{item.error}</div> : null}
                  {item.youtubeId && item.status !== 'failed' ? (
                    <a href={`https://www.youtube.com/watch?v=${item.youtubeId}`} target="_blank" rel="noreferrer" className="block truncate text-xs text-text-3 hover:text-text-2" title="The YouTube upload it came from">
                      {item.youtubeTitle || item.youtubeId}
                    </a>
                  ) : null}
                </div>
                <span className="whitespace-nowrap font-mono text-xs" style={{ color }}>
                  {item.status === 'done' && item.duration ? timeLabel(item.duration) : label}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
};

/** What stopped the queue, in a sentence, and what to do about it. */
const PAUSE_TEXT: Record<IMusicDownloadPause['kind'], { title: string; hint: string; color: string }> = {
  unreachable: {
    title: 'YouTube downloader isn’t running',
    hint: 'Start the youtube-downloader container. Checking again every 30 seconds; the queue carries on by itself.',
    color: '#FF6369',
  },
  outdated: {
    title: 'YouTube refused the download: the downloader needs updating',
    hint: 'Its yt-dlp is probably out of date. In project-emulation-ninja-code run: docker compose up -d --build --no-deps youtube-downloader, then Resume.',
    color: '#E8BC5A',
  },
  blocked: {
    title: 'YouTube is blocking downloads for now',
    hint: 'A bot check or rate limit. Wait a while (an hour or so), then Resume.',
    color: '#E8BC5A',
  },
  storage: {
    title: 'Can’t write to the music library',
    hint: 'Check the drive is connected and has space, then Resume.',
    color: '#FF6369',
  },
};

const PauseBanner = ({ pause, onResume }: { pause: IMusicDownloadPause; onResume: () => void }) => {
  const text = PAUSE_TEXT[pause.kind];
  const since = new Date(pause.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <div className="flex flex-col gap-1.5 rounded-lg px-4 py-3 text-[13px] text-text-2" style={{ border: `1px solid ${text.color}55` }}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium" style={{ color: text.color }}>Paused · {text.title}</span>
        <span className="font-mono text-[11px] text-text-3">since {since}</span>
        <button type="button" className="ml-auto font-medium text-accent hover:text-accent-hover" onClick={onResume}>
          {pause.autoResume ? 'Try now' : 'Resume'}
        </button>
      </div>
      <span className="[text-wrap:pretty]">{text.hint}</span>
      <span className="truncate font-mono text-[11px] text-text-3" title={pause.message}>{pause.message}</span>
    </div>
  );
};

/** Downloads page: music fetched from YouTube (soundtrack "Get album"), refreshed while it runs. */
export const MusicDownloadsSection = () => {
  useMusicDownloadsFeed(true);
  const data = useMusicDownloads((state) => state.data);
  const load = musicDownloadsRefresh;

  if (!data || (!data.groups.length && !data.paused)) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3 pt-2">
        <h2 className="m-0 font-display text-[22px] font-medium">Music</h2>
        <span className="text-[13px] text-text-3">From YouTube, matched to Deezer’s track list</span>
      </div>
      {data.paused ? (
        <PauseBanner pause={data.paused} onResume={() => { void postJson('/api/music-downloads/resume').then(load); }} />
      ) : !data.downloaderOk ? (
        <div className="rounded-lg border border-[#FF636940] px-4 py-3 text-[13px] text-text-2">
          <span className="text-[#FF6369]">YouTube downloader isn’t running</span> at {data.downloaderUrl}. Start the youtube-downloader container before getting albums.
        </div>
      ) : null}
      {data.groups.map((group) => <GroupCard key={group.groupId} group={group} onChange={() => { void load(); }} />)}
    </div>
  );
};
