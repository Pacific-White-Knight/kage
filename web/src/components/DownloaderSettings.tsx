import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteJson, getJson, postJson, putJson } from '../api';
import { bytesLabel, relativeTimeLabel } from '../lib/format';
import { IDownloadAccountTest, IDownloadArchivePassword, IDownloadHostAccount, IDownloadSettings } from '../types';

const folderPick = async (): Promise<string | null> => {
  if (window.mediaNinja) return window.mediaNinja.pickFolder();
  const result = await postJson<{ path: string | null }>('/api/library/pick-folder');
  return result.path;
};

type HostStatus = 'ok' | 'testing' | 'fail' | 'none' | 'unsaved';

const HOST_STATUS: Record<HostStatus, [string, string]> = {
  ok: ['#3DD68C', 'Signed in'],
  testing: ['#A8A6A0', 'Testing…'],
  fail: ['#FF6369', 'Sign-in failed'],
  none: ['#85837D', 'Not set'],
  unsaved: ['#E8BC5A', 'Unsaved changes'],
};

const DEST = [
  { field: 'moviesDir' as const, label: 'Movies', short: 'MOV', tint: '#E8BC5A26', ink: '#E8BC5A', note: 'Matched movies are renamed and copied here', noteColor: '#3DD68C' },
  { field: 'tvDir' as const, label: 'TV', short: 'TV', tint: '#6E9BD626', ink: '#8FB3E3', note: 'Matched episodes are renamed into Season folders here', noteColor: '#3DD68C' },
  { field: 'musicDir' as const, label: 'Music', short: 'MUS', tint: '#3DD68C22', ink: '#3DD68C', note: 'Saved for when TV and music filing are added', noteColor: '#85837D' },
];

const asPasswords = (rows: IDownloadSettings['archivePasswords']): IDownloadArchivePassword[] => rows || [];

const premiumLabel = (iso: string | null | undefined) => {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

const PathField = ({
  value,
  onChange,
  onBlur,
  onBrowse,
  reset,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  onBrowse: () => void;
  reset?: () => void;
}) => (
  <div className="flex h-11 items-center gap-2 rounded-lg border border-line bg-bg py-0 pl-3.5 pr-1 focus-within:border-accent">
    <input
      className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onBlur}
    />
    {reset ? (
      <button type="button" className="flex h-[34px] items-center whitespace-nowrap rounded-md px-2.5 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={reset}>
        Reset
      </button>
    ) : null}
    <button type="button" className="flex h-[34px] items-center whitespace-nowrap rounded-md bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3" onClick={onBrowse}>
      Browse…
    </button>
  </div>
);

const Stepper = ({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) => (
  <div className="flex items-center rounded-lg border border-line bg-bg">
    <button type="button" className="flex h-[38px] w-[38px] items-center justify-center text-lg text-text-2 hover:text-text-1" onClick={() => onChange(Math.max(min, value - 1))}>−</button>
    <span className="w-11 text-center font-mono text-[15px]">{value}</span>
    <button type="button" className="flex h-[38px] w-[38px] items-center justify-center text-lg text-text-2 hover:text-text-1" onClick={() => onChange(Math.min(max, value + 1))}>+</button>
  </div>
);

export const DownloaderSettings = () => {
  const [cfg, setCfg] = useState<IDownloadSettings | null>(null);
  const [message, setMessage] = useState('');
  const [userByHost, setUserByHost] = useState<Record<string, string>>({});
  const [passByHost, setPassByHost] = useState<Record<string, string>>({});
  const [codeByHost, setCodeByHost] = useState<Record<string, string>>({});
  const [statusByHost, setStatusByHost] = useState<Record<string, HostStatus>>({});
  const [testByHost, setTestByHost] = useState<Record<string, IDownloadAccountTest>>({});
  const [reveal, setReveal] = useState<Record<number, boolean>>({});
  const [pwNew, setPwNew] = useState('');

  const load = () => {
    void getJson<IDownloadSettings>('/api/downloads/settings').then((next) => {
      setCfg(next);
      setUserByHost(Object.fromEntries(next.accounts.map((row) => [row.hostId, row.username])));
      setStatusByHost((prev) => {
        const nextStatus = { ...prev };
        for (const account of next.accounts) {
          if (!nextStatus[account.hostId] || nextStatus[account.hostId] === 'testing') {
            nextStatus[account.hostId] = account.configured ? 'ok' : 'none';
          }
        }
        return nextStatus;
      });
    });
  };

  useEffect(() => { load(); }, []);

  const saveFolders = async (patch: Partial<IDownloadSettings>) => {
    setMessage('');
    try {
      const next = await putJson<IDownloadSettings>('/api/downloads/settings', patch);
      setCfg(next);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save');
    }
  };

  const pick = async (field: 'downloadDir' | 'moviesDir' | 'tvDir' | 'musicDir') => {
    try {
      const picked = await folderPick();
      if (picked) await saveFolders({ [field]: picked });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not open a folder picker');
    }
  };

  const saveAccount = async (account: IDownloadHostAccount, event?: FormEvent) => {
    event?.preventDefault();
    setMessage('');
    try {
      const next = await putJson<IDownloadSettings>(`/api/downloads/hosts/${account.hostId}`, {
        username: userByHost[account.hostId] ?? account.username,
        password: passByHost[account.hostId] || undefined,
      });
      setCfg(next);
      setPassByHost((prev) => ({ ...prev, [account.hostId]: '' }));
      setStatusByHost((prev) => ({ ...prev, [account.hostId]: next.accounts.find((row) => row.hostId === account.hostId)?.configured ? 'ok' : 'none' }));
      setMessage(`${account.label} account saved.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save account');
    }
  };

  const testAccount = async (account: IDownloadHostAccount) => {
    setStatusByHost((prev) => ({ ...prev, [account.hostId]: 'testing' }));
    try {
      const result = await postJson<IDownloadAccountTest>(`/api/downloads/hosts/${account.hostId}/test`, {
        username: userByHost[account.hostId] ?? account.username,
        password: passByHost[account.hostId] || undefined,
        code: codeByHost[account.hostId] || undefined,
      });
      setTestByHost((prev) => ({ ...prev, [account.hostId]: result }));
      setStatusByHost((prev) => ({ ...prev, [account.hostId]: result.ok ? 'ok' : 'fail' }));
      setCodeByHost((prev) => ({ ...prev, [account.hostId]: '' }));
      if (result.ok) load();
    } catch (err) {
      setTestByHost((prev) => ({
        ...prev,
        [account.hostId]: { ok: false, message: err instanceof Error ? err.message : 'Test failed' },
      }));
      setStatusByHost((prev) => ({ ...prev, [account.hostId]: 'fail' }));
    }
  };

  const addPassword = async () => {
    const value = pwNew.trim();
    if (!value || !cfg) return;
    if (asPasswords(cfg.archivePasswords).some((row) => row.password === value)) {
      setPwNew('');
      return;
    }
    try {
      const next = await postJson<IDownloadSettings>('/api/downloads/passwords', { password: value });
      setCfg(next);
      setPwNew('');
      setMessage('Password added.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not add password');
    }
  };

  if (!cfg) return <p className="text-sm text-text-3">Loading…</p>;

  const passwords = asPasswords(cfg.archivePasswords);
  const zipStatus = cfg.sevenZipFound
    ? `${cfg.sevenZipPath.trim() ? 'Found at this path' : 'Found on PATH'}${cfg.sevenZipVersion ? ` · ${cfg.sevenZipVersion}` : ''}`
    : '7-Zip not found';

  return (
    <section>
      <div className="mb-1 flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Downloader</h2>
          <p className="m-0 text-sm text-text-2">Premium host accounts, folders and limits for the download queue. Admin only.</p>
        </div>
        <Link to="/downloads" className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-surface-2 px-4 text-sm font-medium text-text-1 hover:bg-surface-3">
          Open Downloads →
        </Link>
      </div>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Host accounts</div>
      <div className="mb-0 overflow-hidden rounded-xl border border-line bg-surface-1">
        {cfg.accounts.map((account) => {
          const status = statusByHost[account.hostId] || (account.configured ? 'ok' : 'none');
          const test = testByHost[account.hostId];
          const [color, label] = HOST_STATUS[status];
          const statusLabel = status === 'ok' && test?.ok && test.premium ? 'Signed in · Premium' : label;
          const until = premiumLabel(test?.premiumUntil);
          const detail = status === 'ok' && test?.ok
            ? [until ? `Premium until ${until}` : null, test.trafficLeft ? `${bytesLabel(test.trafficLeft)} traffic left` : null].filter(Boolean).join(' · ')
            : status === 'fail'
              ? (test?.message || 'Check the username, password or 2FA code.')
              : '';
          return (
            <form key={account.hostId} className="flex flex-col gap-3.5 p-5" onSubmit={(event) => { void saveAccount(account, event); }}>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-base font-semibold">{account.label}</span>
                <span className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-text-3">PREMIUM</span>
                <span className="ml-auto flex items-center gap-1.5 text-[13px]" style={{ color }}>
                  <span className="h-2 w-2 rounded-full" style={{ background: color }} />
                  {statusLabel}
                </span>
              </div>
              <div className="text-[13px] text-text-3">Used to check links and fetch premium download URLs. The password is stored on the server and shown masked.</div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5">
                <label className="flex flex-col gap-1.5 text-xs text-text-2">
                  Username
                  <input
                    className="h-11 rounded-lg border border-line bg-bg px-3.5 font-mono text-sm outline-none focus:border-accent"
                    placeholder="Email or username"
                    value={userByHost[account.hostId] ?? account.username}
                    onChange={(event) => {
                      setUserByHost((prev) => ({ ...prev, [account.hostId]: event.target.value }));
                      setStatusByHost((prev) => ({ ...prev, [account.hostId]: 'unsaved' }));
                    }}
                    autoComplete="off"
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs text-text-2">
                  Password
                  <input
                    type="password"
                    className="h-11 rounded-lg border border-line bg-bg px-3.5 font-mono text-sm outline-none focus:border-accent"
                    placeholder={account.configured ? '••••••••••  (saved)' : 'Password'}
                    value={passByHost[account.hostId] || ''}
                    onChange={(event) => {
                      setPassByHost((prev) => ({ ...prev, [account.hostId]: event.target.value }));
                      setStatusByHost((prev) => ({ ...prev, [account.hostId]: 'unsaved' }));
                    }}
                    autoComplete="new-password"
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs text-text-2">
                  2FA code · for Test only, not stored
                  <input
                    className="h-11 rounded-lg border border-line bg-bg px-3.5 font-mono text-sm outline-none focus:border-accent"
                    placeholder="123456"
                    value={codeByHost[account.hostId] || ''}
                    onChange={(event) => setCodeByHost((prev) => ({ ...prev, [account.hostId]: event.target.value.replace(/\D/g, '').slice(0, 6) }))}
                    autoComplete="one-time-code"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button type="button" className="flex h-10 items-center whitespace-nowrap rounded-lg border border-line px-4 text-sm font-medium hover:bg-surface-2" onClick={() => { void testAccount(account); }}>
                  Test sign-in
                </button>
                <button type="submit" className="flex h-10 items-center whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover">
                  Save account
                </button>
                {detail ? <span className="text-[13px] text-text-3">{detail}</span> : null}
              </div>
            </form>
          );
        })}
        <div className="rounded-b-xl border-t border-line bg-[#111114] px-5 py-3.5 text-[13px] text-text-3">
          More hosts get their own card here as adapters are added. Links from hosts without an adapter show as unsupported in the queue.
        </div>
      </div>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Folders</div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
        <div className="flex flex-col gap-2.5 px-5 py-[18px]">
          <div>
            <div className="text-[15px] font-medium">Download folder</div>
            <div className="mt-[3px] text-[13px] text-text-3">Archives land here and are extracted in place. The filing job watches this folder.</div>
          </div>
          <PathField
            value={cfg.downloadDir}
            onChange={(value) => setCfg({ ...cfg, downloadDir: value })}
            onBlur={() => { void saveFolders({ downloadDir: cfg.downloadDir }); }}
            onBrowse={() => { void pick('downloadDir'); }}
            reset={() => { void saveFolders({ downloadDir: cfg.defaultDownloadDir }); }}
          />
        </div>
        {DEST.map((dest) => (
          <div key={dest.field} className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-4 border-t border-line px-5 py-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-[10px] font-mono text-[11px] font-medium" style={{ background: dest.tint, color: dest.ink }}>{dest.short}</div>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="shrink-0 whitespace-nowrap text-[15px] font-medium">{dest.label} destination</span>
                <span className="text-xs" style={{ color: dest.noteColor }}>{dest.note}</span>
              </div>
              <PathField
                value={cfg[dest.field]}
                onChange={(value) => setCfg({ ...cfg, [dest.field]: value })}
                onBlur={() => { void saveFolders({ [dest.field]: cfg[dest.field] }); }}
                onBrowse={() => { void pick(dest.field); }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Limits and tools</div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
        <div className="flex items-center gap-4 px-5 py-[18px]">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium">Packages at once</div>
            <div className="mt-[3px] text-[13px] text-text-3">How many packages download at the same time</div>
          </div>
          <Stepper value={cfg.packageLimit} min={1} max={10} onChange={(value) => { setCfg({ ...cfg, packageLimit: value }); void saveFolders({ packageLimit: value }); }} />
        </div>
        <div className="flex items-center gap-4 border-t border-line px-5 py-[18px]">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium">Chunk transfers</div>
            <div className="mt-[3px] text-[13px] text-text-3">Shared across every downloading package</div>
          </div>
          <Stepper value={cfg.chunkLimit} min={1} max={40} onChange={(value) => { setCfg({ ...cfg, chunkLimit: value }); void saveFolders({ chunkLimit: value }); }} />
        </div>
        <div className="flex flex-col gap-2.5 border-t border-line px-5 py-[18px]">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="text-[15px] font-medium">7-Zip path</span>
            <span className="ml-auto flex items-center gap-1.5 text-[13px]" style={{ color: cfg.sevenZipFound ? '#3DD68C' : '#FF6369' }}>
              <span>{cfg.sevenZipFound ? '✓' : '✕'}</span>{zipStatus}
            </span>
          </div>
          <input
            className="h-11 rounded-lg border border-line bg-bg px-3.5 font-mono text-sm outline-none focus:border-accent"
            placeholder="Leave empty to use 7z on PATH"
            value={cfg.sevenZipPath}
            onChange={(event) => setCfg({ ...cfg, sevenZipPath: event.target.value })}
            onBlur={() => { void saveFolders({ sevenZipPath: cfg.sevenZipPath }); }}
          />
        </div>
      </div>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Saved archive passwords</div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
        <div className="border-b border-line px-5 py-3.5 text-[13px] text-text-3">Tried in order when an archive needs a password, most recently successful first. Never written to the activity log.</div>
        {passwords.length === 0 ? (
          <p className="px-5 py-4 text-sm text-text-3">None yet.</p>
        ) : passwords.map((row, index) => (
          <div key={`${index}-${row.password}`} className="grid grid-cols-[24px_minmax(0,1fr)_auto_auto] items-center gap-3 py-2.5 pl-5 pr-3" style={{ borderTop: index === 0 ? 0 : '1px solid #2E2E36' }}>
            <span className="font-mono text-xs text-text-3">{index + 1}</span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-mono text-sm">{reveal[index] ? row.password : '•'.repeat(Math.min(14, row.password.length))}</span>
              <span className="text-xs text-text-3">
                {row.lastUsedAt ? relativeTimeLabel(row.lastUsedAt) : 'Not used yet'}
                {row.openCount ? ` · opened ${row.openCount} archive${row.openCount === 1 ? '' : 's'}` : ''}
              </span>
            </div>
            <button
              type="button"
              className="flex h-[30px] items-center rounded-md px-2.5 text-xs text-text-2 hover:bg-surface-2 hover:text-text-1"
              onClick={() => setReveal((prev) => ({ ...prev, [index]: !prev[index] }))}
            >
              {reveal[index] ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              title="Delete password"
              className="flex h-8 w-8 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-danger"
              onClick={() => { void deleteJson(`/api/downloads/passwords/${index}`).then((next) => setCfg(next as IDownloadSettings)); }}
            >
              ✕
            </button>
          </div>
        ))}
        <div className="flex gap-2.5 rounded-b-xl border-t border-line bg-[#111114] px-5 py-3.5">
          <input
            className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-[13px] outline-none focus:border-accent"
            placeholder="Add a password"
            value={pwNew}
            onChange={(event) => setPwNew(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void addPassword(); } }}
          />
          <button type="button" className="flex h-10 items-center whitespace-nowrap rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-line" onClick={() => { void addPassword(); }}>
            Add
          </button>
        </div>
      </div>
      {message ? <p className="mt-3 text-sm text-text-2">{message}</p> : null}
    </section>
  );
};
