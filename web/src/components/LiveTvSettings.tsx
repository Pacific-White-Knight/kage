import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteJson, getJson, postJson, putJson } from '../api';
import { ILiveTvPreset, ILiveTvRecordingSettings, ILiveTvSource } from '../types';
import { FolderBrowser } from './FolderBrowser';
import { PathField } from './PathField';
import { Stepper } from './Stepper';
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

/** An address as the list shows it: account names, passwords and keys left out (the edit form has them). */
const addressShown = (url: string) => {
  try {
    const parsed = new URL(url);
    const query = [...parsed.searchParams.entries()]
      .map(([key, value]) => `${key}=${/user|pass|token|key|auth|secret/i.test(key) ? '•••' : value}`)
      .join('&');
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}${query ? `?${query}` : ''}`;
  } catch {
    return url;
  }
};

interface ISourceEdit {
  id: string;
  name: string;
  /** null: a built-in service, whose addresses are fixed. */
  playlistUrl: string | null;
  guideUrl: string;
}

/** Where recordings go and how many record at once (each is one more connection to the provider). */
const RecordingSettings = () => {
  const [saved, setSaved] = useState<ILiveTvRecordingSettings | null>(null);
  const [dir, setDir] = useState('');
  const [limit, setLimit] = useState(2);
  const [browsing, setBrowsing] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const apply = (next: ILiveTvRecordingSettings) => {
    setSaved(next);
    setDir(next.recordingsDir);
    setLimit(next.recordingLimit);
  };
  useEffect(() => {
    void getJson<ILiveTvRecordingSettings>('/api/livetv/recording-settings').then(apply).catch(() => undefined);
  }, []);
  const save = async (body: { recordingsDir?: string; recordingLimit?: number }, saidText: string) => {
    setNote(null);
    try {
      apply(await putJson<ILiveTvRecordingSettings>('/api/livetv/recording-settings', body));
      setNote({ text: saidText, bad: false });
    } catch (err) {
      setNote({ text: err instanceof Error ? err.message : 'Could not save', bad: true });
    }
  };
  if (!saved) return <p className="m-0 px-5 py-4 text-sm text-text-3">Loading…</p>;
  const isDefault = saved.recordingsDir === saved.recordingsDirDefault;
  const folderSaved = 'Saved. New recordings go there; finished ones stay where they are.';
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
      <div className="flex flex-col gap-2.5 px-5 py-[18px]">
        <div>
          <div className="text-[15px] font-medium">Recordings folder</div>
          <div className="mt-[3px] text-[13px] text-text-3">
            New recordings are saved here, on the server. Settings → Scheduled → Organize recordings can move recognised shows and movies into your libraries (off unless you turn it on).
          </div>
        </div>
        <PathField
          label="Recordings folder"
          value={dir}
          onChange={setDir}
          onBlur={() => { if (dir.trim() !== saved.recordingsDir) void save({ recordingsDir: dir.trim() }, folderSaved); }}
          onBrowse={() => setBrowsing(true)}
          reset={isDefault ? undefined : () => { void save({ recordingsDir: '' }, `Back to the default, ${saved.recordingsDirDefault}.`); }}
        />
        {note ? <p className={`m-0 text-[13px] ${note.bad ? 'text-danger' : 'text-text-3'}`}>{note.text}</p> : null}
      </div>
      <div className="flex items-center gap-4 border-t border-line px-5 py-[18px]">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium">Recordings at once</div>
          <div className="mt-[3px] text-[13px] text-text-3">Each recording is one more stream from the provider; paid IPTV accounts often allow only one or two</div>
        </div>
        <Stepper
          value={limit}
          min={1}
          max={8}
          onChange={(next) => {
            setLimit(next);
            void save({ recordingLimit: next }, `Saved: ${next} at once.`);
          }}
        />
      </div>
      {browsing ? (
        <FolderBrowser
          title="Recordings folder"
          initialPath={saved.recordingsDir}
          onClose={() => setBrowsing(false)}
          onPick={(picked) => {
            setBrowsing(false);
            void save({ recordingsDir: picked }, folderSaved);
          }}
        />
      ) : null}
    </div>
  );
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
  const [editing, setEditing] = useState<ISourceEdit | null>(null);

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

  const saveEdit = () => run(async () => {
    if (!editing) return;
    await putJson(`/api/livetv/sources/${editing.id}`, editing.playlistUrl === null
      ? { name: editing.name }
      : { name: editing.name, playlistUrl: editing.playlistUrl, guideUrl: editing.guideUrl });
    setEditing(null);
  });

  const addPreset = () => run(() => postJson('/api/livetv/sources', { preset: presetId, region }));
  const addPlaylist = () => run(async () => {
    await postJson('/api/livetv/sources', draft);
    setDraft({ name: '', playlistUrl: '', guideUrl: '' });
  });

  return (
    <section>
      <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Live TV</h2>
      <p className="m-0 max-w-[680px] text-sm text-text-2">
        Channels and their guide for the <Link to="/live" className="text-text-1 hover:text-accent">Live</Link> page. Guides refresh every 3 hours. Streams pass through this server, so they work away from home too. Admin only.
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
                className="h-8 shrink-0 rounded-md px-3 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1"
                onClick={() => setEditing(editing?.id === source.id ? null : {
                  id: source.id, name: source.name, playlistUrl: source.playlistUrl, guideUrl: source.guideUrl ?? '',
                })}
              >
                {editing?.id === source.id ? 'Close' : 'Edit'}
              </button>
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
            {source.playlistUrl && editing?.id !== source.id ? (
              <div className="flex flex-col gap-0.5 pl-[52px] font-mono text-[11px] text-text-3">
                <div className="truncate">{addressShown(source.playlistUrl)}</div>
                <div className="truncate">{source.guideUrl ? `Guide: ${addressShown(source.guideUrl)}` : 'Guide: the playlist’s own'}</div>
              </div>
            ) : null}
            {editing?.id === source.id ? (
              <form
                className="mt-1.5 flex flex-col gap-2.5 pl-[52px]"
                onSubmit={(event) => { event.preventDefault(); void saveEdit(); }}
              >
                <input
                  className={`${INPUT} w-[260px]`}
                  aria-label="Name"
                  placeholder="Name"
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                />
                {editing.playlistUrl !== null ? (
                  <>
                    <input
                      className={`${INPUT} font-mono text-[13px]`}
                      aria-label="Playlist URL (M3U)"
                      placeholder="Playlist URL (M3U)"
                      spellCheck={false}
                      value={editing.playlistUrl}
                      onChange={(event) => setEditing({ ...editing, playlistUrl: event.target.value })}
                    />
                    <input
                      className={`${INPUT} font-mono text-[13px]`}
                      aria-label="Guide URL (XMLTV, optional)"
                      placeholder="Guide URL (XMLTV, optional)"
                      spellCheck={false}
                      value={editing.guideUrl}
                      onChange={(event) => setEditing({ ...editing, guideUrl: event.target.value })}
                    />
                  </>
                ) : (
                  <p className="m-0 text-xs text-text-3">A built-in service’s addresses are fixed: only its name changes.</p>
                )}
                <div className="flex items-center gap-2.5">
                  <button type="submit" className="flex h-10 items-center whitespace-nowrap rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-line">
                    Save
                  </button>
                  <button type="button" className="h-10 rounded-lg px-4 text-sm text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  {editing.playlistUrl !== null ? <span className="text-xs text-text-3">A new address loads the channels and guide again.</span> : null}
                </div>
              </form>
            ) : null}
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
          Without a guide URL, the playlist’s own guide is used when it names one. HLS and MPEG-TS streams both play.
        </p>
      </form>
      {message ? <p className="mt-3 text-sm text-danger">{message}</p> : null}

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Recording</div>
      <RecordingSettings />
    </section>
  );
};
