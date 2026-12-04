import { LibraryAccess, LibraryAccessPicker, libraryAccessLabel } from '../components/LibraryAccessPicker';
import { FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { deleteJson, getJson, postJson, putJson } from '../api';
import { ActivityLogSection } from '../components/ActivityLogSection';
import { DownloaderSettings } from '../components/DownloaderSettings';
import { SearchSourcesSettings } from '../components/SearchSourcesSettings';
import { LiveTvSettings } from '../components/LiveTvSettings';
import { Menu } from '../components/Menu';
import { DesktopServerCard } from '../components/DesktopServerCard';
import { UpdatesCard } from '../components/UpdatesCard';
import { desktopPlaybackAvailable, PlaybackSettings } from '../components/PlaybackSettings';
import { hourLabel, LibraryBar, libraryBarShown, RunTicks, taskStatusLine } from '../components/TaskRuns';
import { Toggle } from '../components/Toggle';
import { soundtrackSuggestionsSet, useSoundtrackSuggestions } from '../lib/soundtrack-prefs';
import { DamagedSection } from '../components/DamagedSection';
import { UnmatchedSection } from '../components/UnmatchedSection';
import { appScrollTop } from '../lib/app-scroll';
import { avatarColor, avatarOn } from '../lib/format';
import { useAuth } from '../store/auth';
import { ILibraryRoot, IScanProgress, IScheduledTask, ITasksConfig, IUser, LibraryKind } from '../types';
import { FolderBrowser } from '../components/FolderBrowser';

type SettingsTab = 'libraries' | 'downloader' | 'sources' | 'livetv' | 'unmatched' | 'damaged' | 'tasks' | 'activity' | 'metadata' | 'playback' | 'server' | 'accounts';

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'libraries', label: 'Libraries' },
  // "Files": Unmatched and Damaged, as tabs of one page (#unmatched / #damaged pick the tab).
  { id: 'unmatched', label: 'Files' },
  { id: 'tasks', label: 'Scheduled' },
  { id: 'activity', label: 'Activity log' },
  { id: 'metadata', label: 'Metadata sources' },
  { id: 'downloader', label: 'Downloader' },
  { id: 'sources', label: 'Search sites' },
  { id: 'livetv', label: 'Live TV' },
  // Desktop app (Qt) only: its player's display / audio settings.
  ...(desktopPlaybackAvailable() ? [{ id: 'playback' as const, label: 'Playback' }] : []),
  { id: 'server', label: 'Server' },
  { id: 'accounts', label: 'Accounts' },
];

/** Library folders by type (Movies, TV, Music, Audio, then mixed), then by path, whenever they were added. */
const KIND_ORDER: LibraryKind[] = ['movie', 'tv', 'music', 'audio', 'mixed'];
const rootsSorted = (rows: ILibraryRoot[]) => rows.slice().sort((a, b) => (
  (KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
  || a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true })
));

const KIND_META: Record<LibraryKind, { label: string; short: string; tint: string; ink: string; unit: string; ph: string }> = {
  movie: { label: 'Movies', short: 'MOV', tint: '#E8BC5A26', ink: '#E8BC5A', unit: 'movies', ph: 'Z:\\movies' },
  tv: { label: 'TV', short: 'TV', tint: '#6E9BD626', ink: '#8FB3E3', unit: 'shows', ph: 'Z:\\series' },
  music: { label: 'Music', short: 'MUS', tint: '#3DD68C22', ink: '#3DD68C', unit: 'albums', ph: 'Z:\\music' },
  mixed: { label: 'Mixed', short: 'MIX', tint: '#A8A6A026', ink: '#A8A6A0', unit: 'files', ph: 'Z:\\media' },
  audio: { label: 'Audio', short: 'AUD', tint: '#C08CF026', ink: '#C9A2F2', unit: 'collections', ph: 'Z:\\audio books' },
};

/** Last part of a library path, for short labels ("Z:\\music\\sam" → "sam"). */
const folderName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() || folder;

const LockIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

const TASKS = [
  { id: 'stills', name: 'Generate episode images', desc: 'Grabs a frame from the video for episodes TMDB has no image for', freq: 'nightly' },
  { id: 'intros', name: 'Detect intros', desc: 'Enables Skip intro on TV episodes', freq: 'nightly' },
  { id: 'credits', name: 'Detect credits', desc: 'Starts Up next when credits roll', freq: 'nightly' },
  { id: 'recaps', name: 'Detect recaps and previews', desc: 'Enables Skip recap / Skip preview. Reads whole episodes, so it runs after intros and credits', freq: 'nightly' },
  { id: 'metadata', name: 'Refresh metadata', desc: 'Airing shows weekly (new episode names and images), the rest every 6 months', freq: 'weekly' },
  { id: 'backup', name: 'Back up database', desc: 'Keeps the last 7 backups in the data folder', freq: 'nightly' },
  { id: 'recordings', name: 'Organize recordings', desc: 'Moves Live TV recordings identified as a movie or a show’s episode into your movie and TV libraries. The rest stay in Recordings', freq: 'nightly' },
  { id: 'cleanup', name: 'Clean up cache', desc: 'Off for now: turned on once intro and credits detection is settled, to trim its audio clip cache', freq: 'weekly' },
];

type HealthLevel = 'ok' | 'warn' | 'fail' | 'skip';

interface IAutostartInfo {
  applicable: boolean;
  name: string;
  installed: boolean;
  enabled: boolean;
  state: string | null;
  lastRunAt: string | null;
  lastResult: number | null;
  level: HealthLevel;
  detail: string;
}

interface IServerLibrary {
  path: string;
  kind: LibraryKind;
  reachable: boolean;
}

interface IServerInfo {
  port: number;
  mode?: 'development' | 'production';
  tmdbConfigured: boolean;
  tmdbApiKeyMasked: string | null;
  tmdbKeySource: 'env' | 'file' | null;
  omdbConfigured?: boolean;
  omdbApiKeyMasked?: string | null;
  ffmpeg: boolean;
  ffprobe: boolean;
  ffmpegPath?: string | null;
  ffprobePath?: string | null;
  ffmpegVersion?: string | null;
  /** settings: FFMPEG_PATH or the config file; system: on the PATH; kage: Kage's own download. */
  ffmpegSource?: 'settings' | 'system' | 'kage' | null;
  /** Everything Kage uses works with it (chromaprint and tonemap). */
  ffmpegFull?: boolean;
  ffmpegInstall?: IFfmpegInstall;
  chromaprint?: boolean;
  blackframe?: boolean;
  tonemap?: boolean;
  dataDir: string;
  dataDirWritable?: boolean;
  autostart?: IAutostartInfo;
  libraries?: IServerLibrary[];
  addresses: string[];
}

interface IFfmpegInstall {
  state: 'idle' | 'downloading' | 'done' | 'failed' | 'unavailable';
  phase: 'download' | 'unpack' | 'check' | null;
  done: number;
  total: number;
  error: string | null;
}

/** The ffmpeg row: which one is in use, Kage's own downloading, or what's wrong. */
const ffmpegStatus = (info: IServerInfo | null): { level: HealthLevel; title: string; detail: string | null; retry: boolean } => {
  if (!info) return { level: 'skip', title: '—', detail: null, retry: false };
  const install = info.ffmpegInstall;
  if (install?.state === 'downloading') {
    const pct = install.total ? Math.min(99, Math.floor((install.done / install.total) * 100)) : 0;
    const step = install.phase === 'unpack' ? 'unpacking' : install.phase === 'check' ? 'checking it' : `${pct}%`;
    return {
      level: 'warn',
      title: `Getting ffmpeg… ${step}`,
      detail: 'Downloading Jellyfin’s ffmpeg for this server. Kage uses it as soon as it’s ready.',
      retry: false,
    };
  }
  const failed = install?.state === 'failed' || install?.state === 'unavailable' ? install.error : null;
  if (!info.ffmpeg) {
    return {
      level: 'fail',
      title: 'Missing',
      detail: failed ? `${failed}. Or install ffmpeg on this machine and put it on the PATH.` : 'Install ffmpeg on this machine and put it on the PATH.',
      retry: install?.state !== 'unavailable',
    };
  }
  const where = info.ffmpegSource === 'kage' ? 'Kage’s own' : info.ffmpegSource === 'settings' ? 'Found (FFMPEG_PATH)' : 'Found';
  if (info.ffmpegFull === false || info.chromaprint === false) {
    const lacks = [info.chromaprint === false ? 'chromaprint' : null, info.tonemap === false ? 'HDR tonemap' : null].filter(Boolean).join(' or ');
    return {
      level: 'warn',
      title: `${where}, without ${lacks}`,
      detail: failed
        ? `${info.ffmpegPath ?? ''}\nCouldn’t get Kage’s own: ${failed}`
        : info.ffmpegSource === 'settings' ? `${info.ffmpegPath ?? ''}\nClear FFMPEG_PATH so Kage uses its own.` : info.ffmpegPath ?? null,
      retry: install?.state === 'failed',
    };
  }
  return { level: 'ok', title: where, detail: info.ffmpegPath ?? null, retry: false };
};

const LEVEL_MARK: Record<HealthLevel, { ch: string; color: string }> = {
  ok: { ch: '✓', color: '#3DD68C' },
  warn: { ch: '!', color: '#E8BC5A' },
  fail: { ch: '✕', color: '#FF6369' },
  skip: { ch: '–', color: '#85837D' },
};

const StatusRow = ({
  label,
  level,
  title,
  detail,
  children,
}: {
  label: string;
  level: HealthLevel;
  title: string;
  detail?: string | null;
  children?: ReactNode;
}) => {
  const mark = LEVEL_MARK[level];
  return (
    <div className="grid grid-cols-[160px_minmax(0,1fr)] items-start gap-x-5 gap-y-1 px-5 py-[18px] text-sm">
      <span className="pt-0.5 text-text-3">{label}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-3 text-center font-medium" style={{ color: mark.color }}>{mark.ch}</span>
          <span>{title}</span>
          {children}
        </div>
        {detail ? <div className="mt-1.5 whitespace-pre-line break-all font-mono text-xs text-text-3">{detail}</div> : null}
      </div>
    </div>
  );
};

const CapChip = ({ ok, label }: { ok: boolean; label: string }) => (
  <span
    className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
    style={{
      borderColor: ok ? '#3DD68C55' : '#E8BC5A66',
      color: ok ? '#3DD68C' : '#E8BC5A',
    }}
  >
    {label}
  </span>
);

const tabFromHash = (hash: string): SettingsTab => {
  const id = hash.replace('#', '');
  if (id === 'files') return 'unmatched';
  if (id === 'damaged') return 'damaged';
  return TABS.some((tab) => tab.id === id) ? id as SettingsTab : 'libraries';
};

const FILE_TABS = [['unmatched', 'Unmatched'], ['damaged', 'Damaged']] as const;

const scannedLabel = (iso?: string | null) => {
  if (!iso) return null;
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'Scanned just now';
  if (minutes < 60) return `Scanned ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Scanned ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `Scanned ${days} day${days === 1 ? '' : 's'} ago`;
};

const scanProgressLabel = (progress: IScanProgress) => {
  if (progress.total > 0) {
    // Music matching ends with one MusicBrainz cover lookup per new album.
    if (progress.stage === 'covers') return `Fetching covers · ${progress.current} / ${progress.total} albums`;
    const verb = progress.stage === 'matching' ? 'Matching' : 'Scanning';
    return `${verb} · ${progress.current} / ${progress.total} files`;
  }
  return progress.message || 'Scanning…';
};

const rememberStopped = (progress: IScanProgress | null) => {
  if (!progress?.cancelled && progress?.stage !== 'stopped') return null;
  if (!progress.rootId) return null;
  return { [progress.rootId]: { current: progress.current, total: progress.total } };
};

export const SettingsPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const me = useAuth((s) => s.user);
  const soundtrackSuggestions = useSoundtrackSuggestions();
  const tab = tabFromHash(location.hash);
  const [roots, setRoots] = useState<ILibraryRoot[]>([]);
  const [info, setInfo] = useState<IServerInfo | null>(null);
  const [users, setUsers] = useState<IUser[]>([]);
  const [path, setPath] = useState('');
  const [kind, setKind] = useState<LibraryKind>('movie');
  const [lookupCovers, setLookupCovers] = useState(false);
  // New folder: who sees it (set before its first scan, so nobody else ever sees its content).
  const [newAccess, setNewAccess] = useState<LibraryAccess>('all');
  const [newShares, setNewShares] = useState<string[]>([]);
  // A library whose "Who can see this" editor is open, with the unsaved choice.
  const [accessEdit, setAccessEdit] = useState<{ id: string; access: LibraryAccess; userIds: string[] } | null>(null);
  // Audio: a books folder ("Z:\audio\audio books") starts with Open Library covers on, others off.
  useEffect(() => {
    if (kind === 'audio') setLookupCovers(/book/i.test(path));
  }, [kind, path]);
  const [tmdb, setTmdb] = useState('');
  const [omdb, setOmdb] = useState('');
  const [progress, setProgress] = useState<IScanProgress | null>(null);
  const [scanScope, setScanScope] = useState<'one' | 'all' | null>(null);
  const [stoppedByRoot, setStoppedByRoot] = useState<Record<string, { current: number; total: number }>>({});
  const [jobMessage, setJobMessage] = useState('');
  const [folderMessage, setFolderMessage] = useState('');
  const [picking, setPicking] = useState(false);
  const [tmdbTest, setTmdbTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [keyMessage, setKeyMessage] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [watch, setWatch] = useState(true);
  const [sched, setSched] = useState('6h');
  const [winStart, setWinStart] = useState(2);
  const [winEnd, setWinEnd] = useState(5);
  const [pauseOnStream, setPauseOnStream] = useState(true);
  const [taskOn, setTaskOn] = useState<Record<string, boolean>>(() => Object.fromEntries(TASKS.map((task) => [task.id, task.id !== 'recaps' && task.id !== 'cleanup'])));
  const [taskFreq, setTaskFreq] = useState<Record<string, string>>(() => Object.fromEntries(TASKS.map((task) => [task.id, task.freq])));
  const [taskRows, setTaskRows] = useState<IScheduledTask[]>(() => TASKS.map((task) => ({
    id: task.id,
    name: task.name,
    desc: task.desc,
    enabled: task.id !== 'recaps' && task.id !== 'cleanup',
    cadence: task.freq,
    implemented: task.id !== 'cleanup',
    lastRunAt: null,
    lastDurationMs: null,
    lastMessage: null,
  })));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [adding, setAdding] = useState(false);

  const applyTasks = (data: ITasksConfig) => {
    setWinStart(data.windowStart);
    setWinEnd(data.windowEnd);
    setPauseOnStream(data.pauseOnStream);
    setTaskRows(data.tasks);
    setTaskOn(Object.fromEntries(data.tasks.map((task) => [task.id, task.enabled])));
    setTaskFreq(Object.fromEntries(data.tasks.map((task) => [task.id, task.cadence])));
  };

  const load = () => {
    void getJson<ILibraryRoot[]>('/api/library/roots').then((rows) => setRoots(rootsSorted(rows)));
    void getJson<IServerInfo>('/api/server').then(setInfo);
    void getJson<IScanProgress>('/api/library/scan').then((next) => {
      setProgress(next);
      const stopped = rememberStopped(next);
      if (stopped) setStoppedByRoot((prev) => ({ ...prev, ...stopped }));
    });
    void getJson<IUser[]>('/api/auth/users').then(setUsers);
    void getJson<ITasksConfig>('/api/tasks').then(applyTasks).catch(() => undefined);
  };

  // Kage's own ffmpeg downloading: follow its progress until it's in use.
  const ffmpegRow = ffmpegStatus(info);
  const ffmpegGetting = info?.ffmpegInstall?.state === 'downloading';
  useEffect(() => {
    if (!ffmpegGetting) return undefined;
    const timer = window.setInterval(() => {
      void getJson<IServerInfo>('/api/server').then(setInfo).catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [ffmpegGetting]);
  const ffmpegRetry = () => {
    void postJson('/api/settings/ffmpeg/install').then(load, load);
  };

  const wasRunning = useRef(false);
  useEffect(() => {
    load();
    const source = new EventSource('/api/library/scan/progress');
    source.onmessage = (event) => {
      try { setProgress(JSON.parse(event.data)); } catch { /* ignore */ }
    };
    return () => source.close();
  }, []);

  useEffect(() => {
    if (progress?.running) {
      wasRunning.current = true;
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    setScanScope(null);
    const stopped = rememberStopped(progress);
    if (stopped) setStoppedByRoot((prev) => ({ ...prev, ...stopped }));
    else if (progress?.stage === 'done' || progress?.stage === 'error') setStoppedByRoot({});
    load();
  }, [progress?.running]);

  const taskPolling = tab === 'tasks' && Boolean(progress?.running && progress.stage === 'task');
  useEffect(() => {
    if (!taskPolling) return undefined;
    const timer = window.setInterval(() => {
      void getJson<ITasksConfig>('/api/tasks').then((data) => setTaskRows(data.tasks)).catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [taskPolling]);

  const go = (id: SettingsTab, opts?: { kind?: 'all' | 'movie' | 'tv' | 'music' }) => {
    const search = id === 'unmatched' && opts?.kind && opts.kind !== 'all' ? `?kind=${opts.kind}` : '';
    navigate({ pathname: '/settings', hash: id, search }, { replace: true });
    appScrollTop();
  };

  // The in-app folder browser: the server lists its own folders, so it works from any device.
  const browse = () => {
    setFolderMessage('');
    setPicking(true);
  };

  const addRoot = async (event?: FormEvent) => {
    event?.preventDefault();
    const folder = path.trim();
    if (!folder || picking) return;
    setFolderMessage('');
    try {
      const created = await postJson<{ id: string }>('/api/library/roots', {
        path: folder,
        kind,
        lookupCovers: kind === 'audio' && lookupCovers,
        access: newAccess,
        userIds: newAccess === 'restricted' ? newShares : [],
      });
      setPath('');
      setNewAccess('all');
      setNewShares([]);
      load();
      await startJob('/api/library/scan', { rootId: created.id });
    } catch (err) {
      setFolderMessage(err instanceof Error ? err.message : 'Could not add folder');
    }
  };

  const accessSave = async () => {
    if (!accessEdit) return;
    await putJson(`/api/library/roots/${accessEdit.id}`, {
      access: accessEdit.access,
      userIds: accessEdit.access === 'restricted' ? accessEdit.userIds : [],
    });
    setAccessEdit(null);
    load();
  };

  const saveKey = async (which: 'tmdb' | 'omdb') => {
    const value = which === 'tmdb' ? tmdb.trim() : omdb.trim();
    if (!value) {
      setKeyMessage('Paste a new key to replace the saved one.');
      return;
    }
    await putJson('/api/settings', which === 'tmdb' ? { tmdbApiKey: value } : { omdbApiKey: value });
    setKeyMessage('Saved.');
    if (which === 'tmdb') setTmdb('');
    else setOmdb('');
    load();
  };

  const testKey = async () => {
    setTmdbTest(null);
    try {
      const result = await postJson<{ ok: boolean; message: string }>('/api/settings/tmdb/test', { tmdbApiKey: tmdb || undefined });
      setTmdbTest(result);
    } catch (err) {
      setTmdbTest({ ok: false, message: err instanceof Error ? err.message : 'TMDB test failed' });
    }
  };

  const saveSchedule = async (patch: {
    winStart?: number;
    winEnd?: number;
    pauseOnStream?: boolean;
    taskOn?: Record<string, boolean>;
    taskFreq?: Record<string, string>;
  }) => {
    const nextStart = patch.winStart ?? winStart;
    const nextEnd = patch.winEnd ?? winEnd;
    const nextPause = patch.pauseOnStream ?? pauseOnStream;
    const nextOn = patch.taskOn ?? taskOn;
    const nextFreq = patch.taskFreq ?? taskFreq;
    if (patch.winStart !== undefined) setWinStart(patch.winStart);
    if (patch.winEnd !== undefined) setWinEnd(patch.winEnd);
    if (patch.pauseOnStream !== undefined) setPauseOnStream(patch.pauseOnStream);
    if (patch.taskOn) setTaskOn(patch.taskOn);
    if (patch.taskFreq) setTaskFreq(patch.taskFreq);
    try {
      const saved = await putJson<ITasksConfig>('/api/tasks', {
        windowStart: nextStart,
        windowEnd: nextEnd,
        pauseOnStream: nextPause,
        tasks: taskRows.map((task) => ({
          id: task.id,
          enabled: nextOn[task.id] ?? task.enabled,
          cadence: nextFreq[task.id] ?? task.cadence,
        })),
      });
      applyTasks(saved);
    } catch (err) {
      setJobMessage(err instanceof Error ? err.message : 'Could not save scheduled tasks');
    }
  };

  const startJob = async (url: string, body: Record<string, unknown> = {}) => {
    setJobMessage('');
    setMenuId(null);
    let rootId = typeof body.rootId === 'string' ? body.rootId : null;
    if (!rootId && typeof body.kind === 'string') {
      rootId = roots.find((root) => root.kind === body.kind)?.id ?? null;
    }
    const scanning = url === '/api/library/scan';
    if (scanning) {
      setScanScope(rootId ? 'one' : 'all');
      setStoppedByRoot((prev) => {
        if (!rootId) return {};
        const next = { ...prev };
        delete next[rootId];
        return next;
      });
    } else {
      setScanScope(null);
    }
    setProgress((prev) => ({
      running: true,
      stage: prev?.stage || 'starting',
      current: 0,
      total: 0,
      percent: 0,
      message: 'Starting…',
      rootId,
      cancelled: false,
    }));
    try {
      await postJson(url, body);
    } catch (err) {
      setProgress((prev) => (prev ? { ...prev, running: false } : prev));
      setScanScope(null);
      setJobMessage(err instanceof Error ? err.message : 'Job failed to start');
    }
  };

  const stopJob = async () => {
    setJobMessage('');
    setMenuId(null);
    try {
      await postJson('/api/library/scan/cancel');
    } catch (err) {
      setJobMessage(err instanceof Error ? err.message : 'Could not stop the scan');
    }
  };

  const copyAddr = async (url: string) => {
    try { await navigator.clipboard.writeText(url); } catch { /* ignore */ }
    setCopied(url);
    window.setTimeout(() => setCopied((current) => (current === url ? null : current)), 1500);
  };

  const createUser = async (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) return;
    await postJson('/api/auth/users', { username: username.trim(), password, role: 'member' });
    setUsername('');
    setPassword('');
    setAdding(false);
    load();
  };

  const unmatchedTotal = roots.reduce((sum, root) => sum + (root.unmatchedCount || 0), 0);
  const damagedTotal = roots.reduce((sum, root) => sum + (root.damagedCount || 0), 0);
  const running = Boolean(progress?.running);
  const scanLike = progress?.stage === 'starting' || progress?.stage === 'scanning' || progress?.stage === 'probing' || progress?.stage === 'matching' || progress?.stage === 'covers';
  const libraryScanning = Boolean(running && (scanScope || scanLike));
  const taskRunning = Boolean(running && progress?.stage === 'task');
  const canAdd = path.trim().length > 1;
  const hours = useMemo(() => Array.from({ length: 24 }, (_, hour) => hour), []);

  return (
    <div className={`settings-page px-10 ${tab === 'activity' ? '-mb-10' : 'pb-24'}`}>
      {/* The title and the menu stay put; the section scrolls under them. */}
      <div className="sticky top-0 z-20 -mx-10 bg-bg px-10 pb-10 pt-10">
        <h1 className="m-0 h-11 font-display text-[44px] font-bold leading-none tracking-[-0.025em]">Settings</h1>
      </div>
      <div className="flex flex-wrap items-start gap-14">
        <nav className="sticky top-[124px] flex w-[200px] shrink-0 flex-col gap-0.5">
          {TABS.map((item) => {
            const on = tab === item.id || (item.id === 'unmatched' && tab === 'damaged');
            const badge = item.id === 'libraries' && libraryScanning
              ? '● running'
              : item.id === 'tasks' && taskRunning
                ? '● running'
                : item.id === 'activity' && running
                  ? '● live'
                  : '';
            // Files: unmatched in gold, damaged in red.
            const fileCounts = item.id === 'unmatched' && (unmatchedTotal || damagedTotal) ? (
              <span className="flex gap-1.5 font-mono text-[11px]">
                {unmatchedTotal ? <span className="text-accent">{unmatchedTotal}</span> : null}
                {damagedTotal ? <span className="text-danger">{damagedTotal}</span> : null}
              </span>
            ) : null;
            return (
              <button
                key={item.id}
                type="button"
                className="flex h-[38px] cursor-pointer items-center justify-between gap-2 rounded-lg px-3 text-sm hover:text-text-1"
                style={{
                  fontWeight: on ? 500 : 400,
                  color: on ? '#F2F0EB' : '#A8A6A0',
                  background: on ? '#1C1C21' : 'transparent',
                  boxShadow: on ? 'inset 2px 0 0 #E8BC5A' : 'none',
                }}
                onClick={() => go(item.id)}
              >
                <span>{item.label}</span>
                {badge ? <span className="font-mono text-[11px] text-accent">{badge}</span> : fileCounts}
              </button>
            );
          })}
        </nav>

        <div className={`min-w-0 flex-1 ${tab === 'activity' ? 'max-w-[1100px]' : 'max-w-[980px]'}`}>
          {tab === 'libraries' ? (
            <section>
              <div className="mb-5 flex flex-wrap items-end gap-4">
                <div className="mr-auto">
                  <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Libraries</h2>
                  <p className="text-[14px] text-text-2">Folders Kage watches for movies, shows, music and audio.</p>
                </div>
                <button
                  type="button"
                  className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3"
                  onClick={() => go('unmatched')}
                >
                  Review unmatched
                  {unmatchedTotal ? (
                    <span className="rounded-[9px] bg-accent px-[7px] py-px font-mono text-[11px] text-accent-on">{unmatchedTotal}</span>
                  ) : null}
                </button>
                {damagedTotal ? (
                  <button
                    type="button"
                    className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3"
                    onClick={() => go('damaged')}
                  >
                    Review damaged
                    <span className="rounded-[9px] bg-danger px-[7px] py-px font-mono text-[11px] text-white">{damagedTotal}</span>
                  </button>
                ) : null}
                {libraryScanning ? (
                  <button
                    type="button"
                    className="flex h-10 min-w-[168px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#FF636966] px-[18px] text-sm font-semibold text-danger hover:bg-[#FF63691a]"
                    onClick={() => { void stopJob(); }}
                  >
                    ■ {scanScope === 'all' && roots.length > 1 ? 'Stop all scans' : 'Stop scan'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="flex h-10 min-w-[168px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
                    disabled={running || !roots.length}
                    onClick={() => { void startJob('/api/library/scan', {}); }}
                  >
                    ↻ Scan all
                  </button>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
                {roots.map((root, index) => {
                  const meta = KIND_META[root.kind];
                  const scanning = libraryScanning && progress?.rootId === root.id;
                  const stopped = stoppedByRoot[root.id];
                  const lastScan = stopped
                    ? `Scan stopped · ${stopped.current} of ${stopped.total} files checked`
                    : scannedLabel(root.lastScanAt);
                  const count = root.fileCount
                    ? `${root.itemCount || root.fileCount} ${meta.unit}`
                    : 'Not scanned yet';
                  const accessLabel = libraryAccessLabel(root.access, root.userIds, users);
                  const editing = accessEdit?.id === root.id ? accessEdit : null;
                  return (
                    <div
                      key={root.id}
                      className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-[18px]"
                      style={{ borderTop: index === 0 ? '0' : '1px solid #2E2E36' }}
                    >
                      <div
                        className="flex h-11 w-11 items-center justify-center rounded-[10px] font-mono text-[11px] font-medium tracking-[0.04em]"
                        style={{ background: meta.tint, color: meta.ink }}
                      >
                        {meta.short}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <span className="text-[16px] font-semibold">{meta.label}</span>
                          <span className="min-w-0 truncate font-mono text-[13px] text-text-2">{root.path}</span>
                          {accessLabel ? (
                            <button
                              type="button"
                              title="Who can see this library"
                              className="flex items-center gap-1.5 self-center rounded bg-surface-3 px-1.5 py-0.5 text-[11px] font-medium text-text-1 hover:bg-[#33333B]"
                              onClick={() => setAccessEdit({ id: root.id, access: 'restricted', userIds: root.userIds || [] })}
                            >
                              <LockIcon />
                              {accessLabel}
                            </button>
                          ) : null}
                        </div>
                        {scanning && progress ? (
                          <div className="mt-1.5 flex h-5 max-w-[520px] items-center gap-3">
                            <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-sm bg-surface-3">
                              <div className="h-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${progress.percent || 0}%` }} />
                            </div>
                            <span className="shrink-0 whitespace-nowrap font-mono text-xs text-text-2">
                              {scanProgressLabel(progress)}
                            </span>
                          </div>
                        ) : (
                          <div className="mt-1.5 flex h-5 min-w-0 items-center gap-3.5 whitespace-nowrap text-[13px] leading-[normal] text-text-3">
                            <span className="shrink-0">{count}</span>
                            {lastScan ? (
                              <span className="min-w-0 truncate" style={{ color: stopped ? '#E8BC5A' : undefined }} title={lastScan}>
                                {lastScan}
                              </span>
                            ) : null}
                            {root.unmatchedCount ? (
                              <Link
                                to={root.kind === 'mixed' ? '/settings#unmatched' : `/settings?kind=${root.kind}#unmatched`}
                                className="shrink-0 text-accent"
                              >
                                {root.unmatchedCount} unmatched →
                              </Link>
                            ) : null}
                            {root.damagedCount ? (
                              <Link to="/settings#damaged" className="shrink-0 text-danger">
                                {root.damagedCount} damaged →
                              </Link>
                            ) : null}
                          </div>
                        )}
                      </div>
                      <div className="relative flex items-center gap-2">
                        {scanning ? (
                          <button
                            type="button"
                            title="Stop scan"
                            className="flex h-9 w-[112px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line px-3.5 text-[13px] font-medium text-text-1 hover:border-[#FF636966] hover:bg-[#FF63691a] hover:text-danger"
                            onClick={() => { void stopJob(); }}
                          >
                            <span className="text-[9px]">■</span>Stop scan
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="flex h-9 w-[112px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-line px-3.5 text-[13px] font-medium hover:bg-surface-2 disabled:opacity-50"
                            disabled={running}
                            onClick={() => { void startJob('/api/library/scan', { rootId: root.id }); }}
                          >
                            ↻ Scan
                          </button>
                        )}
                        <Menu open={menuId === root.id} onClose={() => setMenuId(null)}>
                          <button
                            type="button"
                            title="More"
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-base hover:bg-surface-2"
                            style={{ background: menuId === root.id ? '#1C1C21' : 'transparent' }}
                            onClick={() => setMenuId((id) => (id === root.id ? null : root.id))}
                          >
                            ⋯
                          </button>
                          {menuId === root.id ? (
                            <div className="absolute right-0 top-11 z-[9] w-60 rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                              {root.kind === 'audio' ? (
                                <button
                                  type="button"
                                  className="flex min-h-[38px] w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-3"
                                  onClick={() => {
                                    setMenuId(null);
                                    const on = !root.lookupCovers;
                                    void putJson(`/api/library/roots/${root.id}`, { lookupCovers: on }).then(() => {
                                      load();
                                      // Turned on: look up covers now (a scan of this folder fetches the missing ones).
                                      if (on && !running) void startJob('/api/library/scan', { rootId: root.id });
                                    });
                                  }}
                                >
                                  <span className="min-w-0 flex-1">Open Library covers</span>
                                  <span className="font-mono text-[11px]" style={{ color: root.lookupCovers ? '#3DD68C' : '#85837D' }}>{root.lookupCovers ? 'ON' : 'OFF'}</span>
                                </button>
                              ) : (
                                <>
                                  <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { void startJob('/api/library/match', { rootId: root.id }); }}>
                                    Match unmatched files
                                  </button>
                                  <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-sm hover:bg-surface-3" onClick={() => { void startJob('/api/library/scan', { rootId: root.id }); }}>
                                    Refresh all metadata
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="flex min-h-[38px] w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-3"
                                onClick={() => {
                                  setMenuId(null);
                                  setAccessEdit({ id: root.id, access: root.access === 'restricted' ? 'restricted' : 'all', userIds: root.userIds || [] });
                                }}
                              >
                                <span className="min-w-0 flex-1">Who can see this…</span>
                                <span className="font-mono text-[11px] text-text-3">{root.access === 'restricted' ? 'LIMITED' : 'EVERYONE'}</span>
                              </button>
                              <div className="mx-1 my-1.5 h-px bg-line" />
                              <button
                                type="button"
                                className="flex h-[38px] w-full items-center rounded-md px-3 text-sm text-danger hover:bg-surface-3"
                                onClick={() => { setMenuId(null); void deleteJson(`/api/library/roots/${root.id}`).then(load); }}
                              >
                                Remove library
                              </button>
                            </div>
                          ) : null}
                        </Menu>
                      </div>
                      {editing ? (
                        <div className="col-span-3 flex flex-col gap-4 rounded-lg border border-line bg-bg p-4">
                          <LibraryAccessPicker
                            access={editing.access}
                            userIds={editing.userIds}
                            users={users}
                            onChange={(access, userIds) => setAccessEdit({ id: root.id, access, userIds })}
                          />
                          <div className="flex justify-end gap-2">
                            <button type="button" className="h-9 rounded-lg px-3 text-sm text-text-2 hover:text-text-1" onClick={() => setAccessEdit(null)}>Cancel</button>
                            <button
                              type="button"
                              className="h-9 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-on hover:bg-accent-hover"
                              onClick={() => { void accessSave(); }}
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                <form className="flex flex-col gap-3 rounded-b-xl border-t border-line bg-[#111114] p-5" onSubmit={(event) => { void addRoot(event); }}>
                  <div className="text-[14px] font-semibold">Add a folder</div>
                  <div className="flex flex-wrap gap-2.5">
                    <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
                      {(['movie', 'tv', 'music', 'audio'] as LibraryKind[]).map((value) => (
                        <button
                          key={value}
                          type="button"
                          className="flex h-9 items-center whitespace-nowrap rounded-md px-3.5 text-[13px] font-medium"
                          style={{ background: kind === value ? '#26262D' : 'transparent', color: kind === value ? '#F2F0EB' : '#A8A6A0' }}
                          onClick={() => setKind(value)}
                        >
                          {KIND_META[value].label}
                        </button>
                      ))}
                    </div>
                    <div className="flex h-11 min-w-0 flex-[1_1_280px] items-center gap-2 rounded-lg border border-line bg-bg py-0 pl-3.5 pr-1 ">
                      <input
                        className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
                        value={path}
                        onChange={(event) => setPath(event.target.value)}
                        placeholder={`Folder path, e.g. ${KIND_META[kind].ph}`}
                      />
                      <button type="button" className="flex h-[34px] items-center whitespace-nowrap rounded-md bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3" onClick={browse}>
                        Browse…
                      </button>
                      {picking ? (
                        <FolderBrowser
                          title={`${KIND_META[kind].label} library folder`}
                          initialPath={path}
                          onClose={() => setPicking(false)}
                          onPick={(picked) => { setPath(picked); setPicking(false); }}
                        />
                      ) : null}
                    </div>
                    <button
                      type="submit"
                      className="flex h-11 items-center whitespace-nowrap rounded-lg px-5 text-sm font-semibold disabled:cursor-not-allowed"
                      style={{ background: canAdd ? '#E8BC5A' : '#1C1C21', color: canAdd ? '#1A1200' : '#4A4943' }}
                      disabled={!canAdd || picking}
                    >
                      Add & scan
                    </button>
                  </div>
                  <div className="rounded-lg border border-line bg-bg px-4 py-3">
                    <LibraryAccessPicker
                      access={newAccess}
                      userIds={newShares}
                      users={users}
                      onChange={(access, userIds) => { setNewAccess(access); setNewShares(userIds); }}
                    />
                  </div>
                  {kind === 'audio' ? (
                    <div className="flex items-center gap-4 rounded-lg border border-line bg-bg px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-medium leading-[normal]">Look up book covers on Open Library</div>
                        <div className="mt-[3px] text-[12px] leading-[normal] text-text-3">
                          For audiobooks. Folders without a picture get the book&apos;s cover from openlibrary.org (sends the folder&apos;s title). Leave off for radio.
                        </div>
                      </div>
                      <Toggle on={lookupCovers} onToggle={() => setLookupCovers((value) => !value)} />
                    </div>
                  ) : null}
                  <div className="text-[12px] text-text-3">
                    {kind === 'audio'
                      ? 'Audio is for audiobooks, radio shows and comedy: each folder of audio files becomes one collection, its files the parts in order. Browse opens a folder picker on the server.'
                      : 'Browse opens a folder picker on the server. New folders are scanned right away.'}
                  </div>
                  {folderMessage ? <p className="text-sm text-danger">{folderMessage}</p> : null}
                </form>
              </div>

              <div className="mt-4 overflow-hidden rounded-xl border border-line bg-surface-1">
                <div className="flex items-center gap-4 px-5 py-[18px]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-medium leading-[normal]">Watch folders for changes</div>
                    <div className="mt-[3px] text-[13px] leading-[normal] text-text-3">Pick up new and renamed files within a minute.</div>
                  </div>
                  <Toggle on={watch} onToggle={() => setWatch((value) => !value)} />
                </div>
                <div className="flex items-center gap-4 border-t border-line px-5 py-[18px]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-medium leading-[normal]">Scheduled full scan</div>
                    <div className="mt-[3px] text-[13px] leading-[normal] text-text-3">Catches anything the watcher missed, such as network drives.</div>
                  </div>
                  <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
                    {([['off', 'Off'], ['6h', 'Every 6 hours'], ['daily', 'Daily'], ['weekly', 'Weekly']] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className="flex h-[30px] items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                        style={{ background: sched === value ? '#26262D' : 'transparent', color: sched === value ? '#F2F0EB' : '#A8A6A0' }}
                        onClick={() => setSched(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {jobMessage ? <p className="mt-3 text-sm text-danger">{jobMessage}</p> : null}
            </section>
          ) : null}

          {tab === 'unmatched' || tab === 'damaged' ? (
            <div className="mb-6">
              <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Files</h2>
              <p className="text-[14px] text-text-2">Files the scanner couldn&apos;t match to a title, or couldn&apos;t read.</p>
              <div className="mt-5 flex gap-6 border-b border-surface-2">
                {FILE_TABS.map(([id, label]) => {
                  const on = tab === id;
                  const count = id === 'unmatched' ? unmatchedTotal : damagedTotal;
                  return (
                    <button
                      key={id}
                      type="button"
                      className="-mb-px flex h-11 items-center gap-2 text-[15px] font-medium hover:text-text-1"
                      style={{ color: on ? '#F2F0EB' : '#A8A6A0', boxShadow: `inset 0 -2px 0 ${on ? '#E8BC5A' : 'transparent'}` }}
                      onClick={() => go(id)}
                    >
                      {label}
                      <span
                        className="flex h-5 min-w-[20px] items-center justify-center rounded-[10px] px-1.5 font-mono text-[11px]"
                        style={{ background: id === 'damaged' && count ? '#FF6369' : '#26262D', color: id === 'damaged' && count ? '#1A0506' : '#D6D3CC' }}
                      >
                        {count || 0}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {tab === 'unmatched' ? (
            <UnmatchedSection
              running={running}
              progress={progress}
              tmdbConfigured={Boolean(info?.tmdbConfigured)}
              onMatchJob={(body) => { void startJob('/api/library/match', body); }}
              onChanged={load}
            />
          ) : null}

          {tab === 'damaged' ? (
            <DamagedSection
              running={running}
              progress={progress}
              onCoverRetry={() => { void startJob('/api/library/covers/retry'); }}
              onChanged={load}
            />
          ) : null}

          {tab === 'tasks' ? (
            <section>
              <div className="mb-5 flex flex-wrap items-end gap-4">
                <div className="mr-auto">
                  <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Scheduled tasks</h2>
                  <p className="text-[14px] text-text-2">Heavy jobs run inside the maintenance window so they don’t slow down playback.</p>
                </div>
                <span className="font-mono text-xs text-text-3">Next run tonight at {hourLabel(winStart)} · {TASKS.filter((task) => taskOn[task.id] && taskFreq[task.id] === 'nightly').length} nightly tasks</span>
              </div>
              <div className="mb-4 overflow-hidden rounded-xl border border-line bg-surface-1">
                <div className="flex flex-wrap items-center gap-4 px-5 py-[18px]">
                  <div className="min-w-0 flex-[1_1_240px]">
                    <div className="text-[15px] font-medium leading-[normal]">Maintenance window</div>
                    <div className="mt-[3px] text-[13px] leading-[normal] text-text-3">Unfinished tasks pause at the end of the window and resume the next night.</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select className="h-10 cursor-pointer rounded-lg border border-line bg-bg px-3 text-sm" value={winStart} onChange={(event) => { void saveSchedule({ winStart: Number(event.target.value) }); }}>
                      {hours.map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
                    </select>
                    <span className="text-sm text-text-3">to</span>
                    <select className="h-10 cursor-pointer rounded-lg border border-line bg-bg px-3 text-sm" value={winEnd} onChange={(event) => { void saveSchedule({ winEnd: Number(event.target.value) }); }}>
                      {hours.map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
                    </select>
                  </div>
                </div>
                <div className="flex items-center gap-4 border-t border-line px-5 py-[18px]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-medium leading-[normal]">Pause while someone is watching</div>
                    <div className="mt-[3px] text-[13px] leading-[normal] text-text-3">Tasks wait until all streams have stopped for 10 minutes.</div>
                  </div>
                  <Toggle on={pauseOnStream} onToggle={() => { void saveSchedule({ pauseOnStream: !pauseOnStream }); }} />
                </div>
              </div>
              <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
                {taskRows.map((task, index) => {
                  const on = taskOn[task.id] ?? task.enabled;
                  const detect = task.id === 'intros' || task.id === 'credits';
                  // Until the first poll says which tasks this run covers: both detect tasks.
                  const live = Boolean(task.current) || Boolean(
                    taskRunning && on && detect && !taskRows.some((row) => row.current),
                  );
                  const canRun = task.implemented && !progress?.running;
                  const liveCounts = live && !task.current && progress ? { done: progress.current, total: progress.total } : null;
                  return (
                    <div key={task.id} className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-5 px-5 py-4 md:grid-cols-[44px_minmax(0,1fr)_auto_auto]" style={{ borderTop: index === 0 ? '0' : '1px solid #2E2E36' }}>
                      <Toggle
                        on={on}
                        onToggle={() => { if (task.implemented) void saveSchedule({ taskOn: { ...taskOn, [task.id]: !on } }); }}
                        title={!task.implemented ? 'Not built yet' : on ? 'Disable task' : 'Enable task'}
                      />
                      <div className="min-w-0" style={{ opacity: on ? 1 : 0.5 }}>
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <span className="text-[15px] font-medium leading-[normal]">{task.name}</span>
                          <span className="text-[13px] leading-[normal] text-text-3">{task.desc}</span>
                        </div>
                        {libraryBarShown(task.library, live) ? <LibraryBar library={task.library} /> : null}
                        <div className="mt-2 font-mono text-[12px] text-text-3">{taskStatusLine(task, on, winEnd, liveCounts, live && taskRunning ? progress?.message || '' : '')}</div>
                      </div>
                      <div className="hidden md:block"><RunTicks runs={task.runs} dim={!on} taskId={task.id} /></div>
                      <div className="flex items-center gap-2">
                        <select className="h-9 cursor-pointer rounded-lg border border-line bg-bg px-2.5 text-[13px]" value={taskFreq[task.id] ?? task.cadence} onChange={(event) => { void saveSchedule({ taskFreq: { ...taskFreq, [task.id]: event.target.value } }); }}>
                          <option value="nightly">Nightly</option>
                          <option value="weekly">Weekly</option>
                          <option value="monthly">Monthly</option>
                        </select>
                        {live ? (
                          <button
                            type="button"
                            className="flex h-9 w-[92px] items-center justify-center rounded-lg text-[13px] font-medium text-text-2 hover:bg-surface-2 hover:text-text-1"
                            onClick={() => { void stopJob(); }}
                          >
                            Stop
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canRun}
                            className="flex h-9 w-[92px] items-center justify-center rounded-lg border border-line text-[13px] font-medium disabled:opacity-40"
                            title={task.implemented ? (progress?.running ? 'A library job is already running' : 'Run now') : 'Not implemented yet'}
                            onClick={() => { void startJob(`/api/tasks/${task.id}/run`); }}
                          >
                            ▶ Run now
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {tab === 'activity' ? <ActivityLogSection /> : null}

          {tab === 'metadata' ? (
            <section>
              <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Metadata sources</h2>
              <p className="mb-5 text-[14px] text-text-2">Where titles, artwork and ratings come from. Keys are stored on the server and never sent back to the browser.</p>
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-1 p-5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[16px] font-semibold">TMDB</span>
                    <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-text-3">REQUIRED</span>
                    <span className={`ml-auto flex items-center gap-1.5 text-[13px] ${info?.tmdbConfigured ? 'text-success' : 'text-text-3'}`}>
                      <span className="h-2 w-2 rounded-full" style={{ background: info?.tmdbConfigured ? '#3DD68C' : 'transparent', border: info?.tmdbConfigured ? '0' : '1.5px solid #4A4943' }} />
                      {tmdbTest ? tmdbTest.message : info?.tmdbConfigured ? 'Connected' : 'Not set'}
                    </span>
                  </div>
                  <div className="text-[13px] text-text-3">Titles, overviews, posters, backgrounds, cast and TMDB user score.</div>
                  <div className="flex flex-wrap gap-2.5">
                    <input
                      className="h-11 min-w-0 flex-[1_1_280px] rounded-lg border border-line bg-bg px-3.5 font-mono text-sm outline-none"
                      placeholder={info?.tmdbApiKeyMasked || 'Paste TMDB key'}
                      value={tmdb}
                      onChange={(event) => setTmdb(event.target.value)}
                      autoComplete="off"
                    />
                    <button type="button" className="flex h-11 items-center whitespace-nowrap rounded-lg border border-line px-4 text-sm font-medium hover:bg-surface-2" onClick={() => { void testKey(); }}>Test</button>
                    <button type="button" className="flex h-11 items-center whitespace-nowrap rounded-lg bg-surface-3 px-[18px] text-sm font-medium hover:bg-line" onClick={() => { void saveKey('tmdb'); }}>
                      {info?.tmdbApiKeyMasked ? 'Replace key' : 'Save'}
                    </button>
                  </div>
                </div>
                <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-1 p-5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[16px] font-semibold">OMDb</span>
                    <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-text-3">OPTIONAL</span>
                    <span className={`ml-auto flex items-center gap-1.5 text-[13px] ${info?.omdbConfigured ? 'text-success' : 'text-text-3'}`}>
                      <span className="h-2 w-2 rounded-full" style={{ background: info?.omdbConfigured ? '#3DD68C' : 'transparent', border: info?.omdbConfigured ? '0' : '1.5px solid #4A4943' }} />
                      {info?.omdbConfigured ? 'Connected' : 'Not set'}
                    </span>
                  </div>
                  <div className="text-[13px] text-text-3">Adds IMDb, Rotten Tomatoes and Metacritic scores to title pages.</div>
                  <div className="flex flex-wrap gap-2.5">
                    <input
                      className="h-11 min-w-0 flex-[1_1_280px] rounded-lg border border-line bg-bg px-3.5 font-mono text-sm outline-none"
                      placeholder={info?.omdbApiKeyMasked || 'Paste OMDb key'}
                      value={omdb}
                      onChange={(event) => setOmdb(event.target.value)}
                      autoComplete="off"
                    />
                    <button type="button" className="flex h-11 items-center whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover" onClick={() => { void saveKey('omdb'); }}>Save</button>
                  </div>
                </div>
                <div className="flex items-center gap-4 rounded-xl border border-line bg-surface-1 p-5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-[16px] font-semibold">Soundtracks</span>
                      <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-text-3">DEEZER · WIKIDATA</span>
                    </div>
                    <div className="mt-1.5 text-[13px] text-text-3">
                      Suggest a movie’s soundtrack album when it isn’t in your music library, with previews and where to get it. This device only.
                    </div>
                  </div>
                  <Toggle on={soundtrackSuggestions} onToggle={() => soundtrackSuggestionsSet(!soundtrackSuggestions)} title="Soundtrack suggestions" />
                </div>
              </div>
              {keyMessage ? <p className="mt-3 text-sm text-text-2">{keyMessage}</p> : null}
            </section>
          ) : null}

          {tab === 'downloader' ? <DownloaderSettings /> : null}

          {tab === 'sources' ? <SearchSourcesSettings /> : null}

          {tab === 'livetv' ? <LiveTvSettings /> : null}

          {tab === 'playback' ? <PlaybackSettings /> : null}

          {tab === 'server' ? (
            <section>
              <div className="mb-5 flex flex-wrap items-end gap-4">
                <div className="mr-auto">
                  <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Server</h2>
                  <p className="text-[14px] text-text-2">
                    {info?.mode === 'production'
                      ? 'Whether this machine can scan, transcode, and start itself after you log in.'
                      : 'Development process. Autostart only matters when you close the IDE.'}
                  </p>
                </div>
                <span className="rounded border border-line px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide text-text-3">
                  {info?.mode === 'production' ? 'Production' : 'Development'}
                </span>
                <button
                  type="button"
                  className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3"
                  onClick={load}
                >
                  ↻ Recheck
                </button>
              </div>
              <UpdatesCard />
              <DesktopServerCard />
              <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
                <StatusRow label="ffmpeg" {...ffmpegRow}>
                  {info?.ffmpegVersion ? <span className="font-mono text-xs text-text-3">{info.ffmpegVersion}</span> : null}
                  {info?.ffmpeg ? (
                    <>
                      <CapChip ok={Boolean(info.chromaprint)} label="chromaprint" />
                      <CapChip ok={Boolean(info.blackframe)} label="blackdetect" />
                      <CapChip ok={Boolean(info.tonemap)} label="tonemap" />
                    </>
                  ) : null}
                  {ffmpegRow.retry ? (
                    <button
                      type="button"
                      className="rounded-md bg-surface-2 px-2.5 py-1 text-xs font-medium hover:bg-surface-3"
                      onClick={ffmpegRetry}
                    >
                      {info?.ffmpegInstall?.state === 'failed' ? 'Try again' : 'Get ffmpeg'}
                    </button>
                  ) : null}
                </StatusRow>
                <div className="border-t border-line">
                  <StatusRow
                    label="ffprobe"
                    level={!info ? 'skip' : info.ffprobe ? 'ok' : 'fail'}
                    title={!info ? '—' : info.ffprobe ? 'Found' : 'Missing'}
                    detail={info?.ffprobePath || null}
                  />
                </div>
                <div className="border-t border-line">
                  <StatusRow
                    label="Data folder"
                    level={!info ? 'skip' : info.dataDirWritable === false ? 'fail' : 'ok'}
                    title={!info ? '—' : info.dataDirWritable === false ? 'Not writable' : 'Writable'}
                    detail={info?.dataDir ?? null}
                  />
                </div>
                <div className="border-t border-line">
                  <StatusRow
                    label="Start at logon"
                    level={info?.autostart?.level ?? 'skip'}
                    title={
                      !info?.autostart
                        ? '—'
                        : info.autostart.installed
                          ? (info.autostart.enabled ? `Task ${info.autostart.state || 'Ready'}` : 'Disabled')
                          : (info.mode === 'production' ? 'Not installed' : 'Not needed in development')
                    }
                    detail={info?.autostart?.detail ?? null}
                  />
                </div>
                <div className="border-t border-line">
                  <StatusRow
                    label="Libraries"
                    level={
                      !info?.libraries?.length
                        ? 'skip'
                        : info.libraries.some((root) => !root.reachable)
                          ? 'warn'
                          : 'ok'
                    }
                    title={
                      !info
                        ? '—'
                        : !info.libraries?.length
                          ? 'No folders yet'
                          : info.libraries.every((root) => root.reachable)
                            ? `${info.libraries.length} folder${info.libraries.length === 1 ? '' : 's'} reachable`
                            : `${info.libraries.filter((root) => !root.reachable).length} of ${info.libraries.length} folders missing`
                    }
                    detail={
                      (info?.libraries || [])
                        .filter((root) => !root.reachable)
                        .map((root) => root.path)
                        .join('\n') || null
                    }
                  />
                </div>
                <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-x-5 border-t border-line px-5 py-[18px] text-sm">
                  <span className="text-text-3">Port</span>
                  <span className="font-mono">{info?.port ?? '—'}</span>
                </div>
                <div className="border-t border-line p-5">
                  <div className="mb-1 text-[15px] font-medium leading-[normal]">Open on your network</div>
                  <div className="mb-3.5 text-[13px] leading-[normal] text-text-3">Use any of these addresses from another device on the LAN or Tailscale.</div>
                  <div className="flex flex-col gap-2">
                    {(info?.addresses || []).map((addr, index) => {
                      const url = `http://${addr}:${info?.port}`;
                      return (
                        <div key={`${addr}:${index}`} className="flex h-11 items-center gap-3 rounded-lg border border-line bg-bg py-0 pl-3.5 pr-1.5">
                          <a href={url} className="min-w-0 flex-1 truncate font-mono text-sm">{url}</a>
                          <button
                            type="button"
                            className="flex h-8 items-center whitespace-nowrap rounded-md bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3"
                            style={{ color: copied === url ? '#3DD68C' : '#F2F0EB' }}
                            onClick={() => { void copyAddr(url); }}
                          >
                            {copied === url ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {tab === 'accounts' ? (
            <section>
              <div className="mb-5 flex flex-wrap items-end gap-4">
                <div className="mr-auto">
                  <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Accounts</h2>
                  <p className="text-[14px] text-text-2">Everyone in the household gets their own profile, watch history and ratings.</p>
                </div>
                <button type="button" className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover" onClick={() => setAdding(true)}>
                  + Add profile
                </button>
              </div>
              <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
                {users.map((user, index) => {
                  const color = avatarColor(user.username);
                  const you = user.id === me?.id;
                  return (
                    <div key={user.id} className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4" style={{ borderTop: index === 0 ? '0' : '1px solid #2E2E36' }}>
                      <div className="flex h-12 w-12 items-center justify-center rounded-full text-lg font-semibold" style={{ background: color, color: avatarOn(color) }}>
                        {user.username.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="text-[16px] font-semibold">{user.username}</span>
                          <span
                            className="rounded px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wide"
                            style={{ background: user.role === 'admin' ? '#E8BC5A' : '#26262D', color: user.role === 'admin' ? '#1A1200' : '#F2F0EB' }}
                          >
                            {user.role.toUpperCase()}
                          </span>
                          {you ? <span className="text-xs text-text-3">You</span> : null}
                        </div>
                        {user.role !== 'admin' ? (() => {
                          const hidden = roots.filter((root) => root.access === 'restricted' && !(root.userIds || []).includes(user.id));
                          return hidden.length ? (
                            <div className="mt-1 truncate text-[12px] text-text-3" title={hidden.map((root) => root.path).join('\n')}>
                              Doesn&apos;t see: {hidden.map((root) => `${KIND_META[root.kind].label} · ${folderName(root.path)}`).join(', ')}
                            </div>
                          ) : null;
                        })() : null}
                      </div>
                      {user.role !== 'admin' ? (
                        <button type="button" className="text-[13px] text-danger" onClick={() => { void deleteJson(`/api/auth/users/${user.id}`).then(load); }}>
                          Delete profile
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {adding ? (
                  <form className="flex flex-wrap gap-2.5 border-t border-line p-5" onSubmit={(event) => { void createUser(event); }}>
                    <input className="h-10 min-w-[160px] flex-1 rounded-lg border border-line bg-bg px-3 text-sm" placeholder="Username" value={username} onChange={(event) => setUsername(event.target.value)} />
                    <input type="password" className="h-10 min-w-[160px] flex-1 rounded-lg border border-line bg-bg px-3 text-sm" placeholder="Password" value={password} onChange={(event) => setPassword(event.target.value)} />
                    <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-on">Create</button>
                    <button type="button" className="h-10 rounded-lg px-3 text-sm text-text-2" onClick={() => setAdding(false)}>Cancel</button>
                  </form>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
};
