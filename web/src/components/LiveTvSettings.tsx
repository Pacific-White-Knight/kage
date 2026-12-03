import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteJson, getJson, postJson, putJson } from '../api';
import { ILiveTvPreset, ILiveTvSource } from '../types';
import { Toggle } from './Toggle';

type SourceRow = ILiveTvSource & { hiddenCount: number };

const INPUT = 'h-10 min-w-0 rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-[#4A4943]';
const SELECT = `${INPUT} pr-8`;

const agoLabel = (iso: string | null) => {
  if (!iso) return 'Not loaded yet';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'Updated just now';
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `Updated ${hours} h ago` : `Updated ${Math.round(hours / 24)} d ago`;
};

/** Settings > Live TV: where the channels and guide come from. */
export const LiveTvSettings = () => {
  const [sources, setSources] = useState<SourceRow[] | null>(null);
  const [presets, setPresets] = useState<ILiveTvPreset[]>([]);
  const [presetId, setPresetId] = useState('');
  const [region, setRegion] = useState('');
  const [draft, setDraft] = useState({ name: '', playlistUrl: '', guideUrl: '' });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSources(await getJson<SourceRow[]>('/api/livetv/sources'));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not load the sources');
    }
  }, []);

  useEffect(() => {
    void load();
    void getJson<ILiveTvPreset[]>('/api/livetv/presets').then((list) => {
      setPresets(list);
      if (list[0]) {
        setPresetId(list[0].id);
        setRegion(list[0].regions[0]?.id ?? '');
      }
    });
  }, [load]);

  // Follow refreshes while any is running.
  const refreshing = Boolean(sources?.some((source) => source.refreshing));
  useEffect(() => {
    if (!refreshing) return undefined;
    const timer = window.setInterval(() => { void load(); }, 2000);
    return () => window.clearInterval(timer);
  }, [refreshing, load]);

  const preset = presets.find((item) => item.id === presetId);

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await work();
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const addPreset = () => run(() => postJson('/api/livetv/sources', { preset: presetId, region }));
  const addPlaylist = () => run(async () => {
    await postJson('/api/livetv/sources', draft);
    setDraft({ name: '', playlistUrl: '', guideUrl: '' });
  });

  return (
    <section>
      <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Live TV</h2>
      <p className="m-0 max-w-[680px] text-sm text-text-2">
        Channels and their guide for the <Link to="/live" className="text-text-1 hover:text-accent">Live</Link> page. Guides refresh every 6 hours. Streams pass through this server, so they work away from home too. Admin only.
      </p>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Sources</div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
        {!sources ? <p className="m-0 px-5 py-4 text-sm text-text-3">Loading…</p> : null}
        {sources && sources.length === 0 ? <p className="m-0 px-5 py-4 text-sm text-text-3">None yet. Add a free service or a playlist below.</p> : null}
        {sources?.map((source, index) => (
          <div key={source.id} className="flex flex-col gap-1.5 px-5 py-4" style={{ borderTop: index === 0 ? 0 : '1px solid #2E2E36' }}>
            <div className="flex items-center gap-3">
              <Toggle
                on={source.enabled}
                title={source.enabled ? 'In the guide' : 'Left out of the guide'}
                onToggle={() => { void run(() => putJson(`/api/livetv/sources/${source.id}`, { enabled: !source.enabled })); }}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">{source.name}</div>
                <div className="truncate text-xs text-text-3">
                  {source.refreshing ? 'Loading channels and guide…' : `${source.channelCount} channels · ${source.programCount} programs · ${agoLabel(source.refreshedAt)}`}
                  {source.hiddenCount ? ` · ${source.hiddenCount} hidden` : ''}
                </div>
              </div>
              {source.hiddenCount ? (
                <button type="button" className="h-8 shrink-0 rounded-md px-3 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => { void run(() => postJson(`/api/livetv/sources/${source.id}/unhide`)); }}>
                  Show hidden
                </button>
              ) : null}
              <button
                type="button"
                disabled={source.refreshing}
                className="h-8 shrink-0 rounded-md px-3 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1 disabled:opacity-40"
                onClick={() => { void run(() => postJson(`/api/livetv/sources/${source.id}/refresh`)); }}
              >
                {source.refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
              <button
                type="button"
                title={`Remove ${source.name}`}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-danger"
                onClick={() => { void run(() => deleteJson(`/api/livetv/sources/${source.id}`)); }}
              >
                ✕
              </button>
            </div>
            {source.error ? <div className="pl-[52px] text-[13px] text-danger">{source.error}</div> : null}
            {source.playlistUrl ? <div className="truncate pl-[52px] font-mono text-[11px] text-text-3">{source.playlistUrl}</div> : null}
          </div>
        ))}
      </div>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Add a free service</div>
      <form
        className="flex flex-wrap items-center gap-2.5 rounded-xl border border-line bg-surface-1 px-5 py-4"
        onSubmit={(event) => { event.preventDefault(); void addPreset(); }}
      >
        <select
          className={SELECT}
          aria-label="Service"
          value={presetId}
          onChange={(event) => {
            const next = presets.find((item) => item.id === event.target.value);
            setPresetId(event.target.value);
            if (next && !next.regions.some((item) => item.id === region)) setRegion(next.regions[0]?.id ?? '');
          }}
        >
          {presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className={SELECT} aria-label="Region" value={region} onChange={(event) => setRegion(event.target.value)}>
          {preset?.regions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <button type="submit" className="flex h-10 items-center whitespace-nowrap rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-line">
          Add service
        </button>
        <p className="m-0 basis-full text-xs text-text-3">
          Free, with ads, and unofficial: the guide comes from i.mjh.nz and may stop working if the service changes. The channels you get follow the country of this server’s internet connection.
        </p>
      </form>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Add a playlist</div>
      <form
        className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface-1 px-5 py-4"
        onSubmit={(event) => { event.preventDefault(); void addPlaylist(); }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <input className={`${INPUT} w-[170px]`} aria-label="Name" placeholder="Name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <input
            className={`${INPUT} flex-1 basis-[300px] font-mono text-[13px]`}
            aria-label="Playlist URL (M3U)"
            placeholder="Playlist URL (M3U)"
            spellCheck={false}
            value={draft.playlistUrl}
            onChange={(event) => setDraft({ ...draft, playlistUrl: event.target.value })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            className={`${INPUT} flex-1 basis-[300px] font-mono text-[13px]`}
            aria-label="Guide URL (XMLTV, optional)"
            placeholder="Guide URL (XMLTV, optional)"
            spellCheck={false}
            value={draft.guideUrl}
            onChange={(event) => setDraft({ ...draft, guideUrl: event.target.value })}
          />
          <button type="submit" className="flex h-10 items-center whitespace-nowrap rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-line">
            Add playlist
          </button>
        </div>
        <p className="m-0 text-xs text-text-3">
          Without a guide URL, the playlist’s own guide is used when it names one. Only HLS streams play for now.
        </p>
      </form>
      {message ? <p className="mt-3 text-sm text-danger">{message}</p> : null}
    </section>
  );
};
