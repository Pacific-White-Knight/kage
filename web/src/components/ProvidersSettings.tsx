import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteJson, getJson, postJson } from '../api';
import { relativeTimeLabel } from '../lib/format';
import {
  IProviderConnection, IProviderDetail, IProviderSearchHit, IProviderSyncResult, IProviderTitleRow,
} from '../types';
import { BusyLabel } from './BusyLabel';

const INPUT = 'h-10 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-[#4A4943]';

const countLine = (row: IProviderConnection) => {
  const bits = [
    row.movieCount ? `${row.movieCount} movie${row.movieCount === 1 ? '' : 's'}` : '',
    row.seriesCount ? `${row.seriesCount} show${row.seriesCount === 1 ? '' : 's'}` : '',
    row.unmatchedCount ? `${row.unmatchedCount} not matched` : '',
  ].filter(Boolean);
  return bits.join(' · ') || 'No titles yet';
};

const syncLine = (sync: IProviderSyncResult) => {
  const bits = [
    sync.added ? `Linked ${sync.added}` : '',
    sync.already ? `${sync.already} already in this store` : '',
    sync.unmatched ? `${sync.unmatched} didn't match` : '',
  ].filter(Boolean);
  return bits.join(' · ') || 'Nothing new to add';
};

const titleHref = (row: IProviderTitleRow) => (
  row.libraryId ? (row.kind === 'tv' ? `/tv/${row.libraryId}` : `/movies/${row.libraryId}`) : null
);

const ProviderCard = ({
  row,
  open,
  onToggle,
  onChanged,
}: {
  row: IProviderConnection;
  open: boolean;
  onToggle: () => void;
  onChanged: (next: IProviderConnection) => void;
}) => {
  const [detail, setDetail] = useState<IProviderDetail | null>(null);
  const [account, setAccount] = useState(row.accountLabel || '');
  const [libraryText, setLibraryText] = useState('');
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmOut, setConfirmOut] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'movie' | 'tv'>('movie');
  const [hits, setHits] = useState<IProviderSearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    setAccount(row.accountLabel || '');
  }, [row.accountLabel]);

  useEffect(() => {
    if (!open || !row.connected) return undefined;
    let live = true;
    void getJson<IProviderDetail>(`/api/providers/${row.id}`).then((data) => {
      if (live) setDetail(data);
    }).catch((err: Error) => {
      if (live) setError(err.message);
    });
    return () => { live = false; };
  }, [open, row.connected, row.id, row.lastSyncAt]);

  useEffect(() => {
    if (!open || !row.connected) return undefined;
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      setSearching(false);
      return undefined;
    }
    let live = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void getJson<IProviderSearchHit[]>(`/api/providers/search?q=${encodeURIComponent(q)}&kind=${kind}`).then((data) => {
        if (live) setHits(data);
      }).catch((err: Error) => {
        if (live) setError(err.message);
      }).finally(() => {
        if (live) setSearching(false);
      });
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, kind, open, row.connected]);

  const apply = (data: { provider: IProviderDetail; sync: IProviderSyncResult | null }) => {
    setDetail(data.provider);
    onChanged(data.provider);
    setLibraryText('');
    setReplace(false);
    setNotice(data.sync ? syncLine(data.sync) : 'Signed in');
    setError('');
  };

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('connect');
    setError('');
    try {
      const data = await postJson<{ provider: IProviderDetail; sync: IProviderSyncResult | null }>(
        `/api/providers/${row.id}/connect`,
        { accountLabel: account.trim(), libraryText, replace },
      );
      apply(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in');
    } finally {
      setBusy('');
    }
  };

  const importMore = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('sync');
    setError('');
    try {
      const data = await postJson<{ provider: IProviderDetail; sync: IProviderSyncResult }>(
        `/api/providers/${row.id}/sync`,
        { libraryText, replace },
      );
      apply(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import titles');
    } finally {
      setBusy('');
    }
  };

  const addHit = async (hit: IProviderSearchHit) => {
    setBusy(`add:${hit.tmdbId}`);
    setError('');
    try {
      const data = await postJson<IProviderDetail>(`/api/providers/${row.id}/titles`, { tmdbId: hit.tmdbId, kind: hit.kind });
      setDetail(data);
      onChanged(data);
      setNotice(`Added ${hit.title}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that title');
    } finally {
      setBusy('');
    }
  };

  const removeTitle = async (title: IProviderTitleRow) => {
    setBusy(`rm:${title.id}`);
    setError('');
    try {
      const data = await deleteJson<IProviderDetail>(`/api/providers/${row.id}/titles/${title.id}`);
      setDetail(data);
      onChanged(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove that title');
    } finally {
      setBusy('');
    }
  };

  const signOut = async () => {
    setBusy('out');
    setError('');
    try {
      const data = await deleteJson<IProviderDetail>(`/api/providers/${row.id}`);
      setDetail(null);
      setConfirmOut(false);
      setNotice('');
      onChanged(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out');
    } finally {
      setBusy('');
    }
  };

  const titles = detail?.id === row.id ? detail.titles : [];

  return (
    <div className="rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-4 px-5 py-4">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-medium"
          style={{ background: row.tint, color: row.ink }}
        >
          {row.short}
        </span>
        <div className="mr-auto min-w-0">
          <div className="text-[15px] font-medium">{row.name}</div>
          <div className="mt-0.5 text-[13px] text-text-3">
            {row.connected ? `Signed in as ${row.accountLabel}` : row.blurb}
          </div>
          {row.connected ? (
            <div className="mt-1 text-[13px] text-text-2">
              {countLine(row)}
              {row.lastSyncAt ? ` · synced ${relativeTimeLabel(row.lastSyncAt)}` : ''}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3"
          onClick={onToggle}
        >
          {row.connected ? (open ? 'Close' : 'Library') : (open ? 'Close' : 'Sign in')}
        </button>
      </div>

      {open && !row.connected ? (
        <form className="flex flex-col gap-4 border-t border-line px-5 py-5" onSubmit={connect}>
          <p className="m-0 max-w-[640px] text-sm leading-relaxed text-text-2">
            Kage keeps this account name on your server. It does not ask for the {row.name} password, and it cannot play {row.name}&apos;s video. Paste the titles you own, or sign in and add them by search. A year picks the right film.
          </p>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-text-2">Account</span>
            <input
              className={INPUT}
              value={account}
              autoComplete="off"
              placeholder="you@example.com"
              onChange={(event) => setAccount(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-text-2">Titles you own</span>
            <textarea
              className="min-h-[140px] rounded-lg border border-line bg-bg px-3 py-2.5 font-mono text-sm outline-none focus:border-[#4A4943]"
              value={libraryText}
              placeholder={'The Matrix (1999)\nThe Office (2005) tv'}
              onChange={(event) => setLibraryText(event.target.value)}
            />
          </label>
          <div className="text-[13px] text-text-3">One title per line. Put tv at the end for a series. A CSV or JSON list works too.</div>
          {error ? <p className="m-0 text-sm text-danger">{error}</p> : null}
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={Boolean(busy) || !account.trim()}
              className="flex h-10 items-center rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on disabled:opacity-50"
            >
              <BusyLabel busy={busy === 'connect'} label="Sign in" busyLabel="Signing in" />
            </button>
          </div>
        </form>
      ) : null}

      {open && row.connected ? (
        <div className="flex flex-col gap-5 border-t border-line px-5 py-5">
          <p className="m-0 max-w-[640px] text-sm leading-relaxed text-text-2">
            Titles that match are filed into Movies and TV, the same way a library folder does. Watch on the title page opens {row.name}. A file you already have still plays here.
          </p>
          {notice ? <p className="m-0 text-sm text-text-2">{notice}</p> : null}
          {row.lastError ? <p className="m-0 text-sm text-danger">{row.lastError}</p> : null}
          {error ? <p className="m-0 text-sm text-danger">{error}</p> : null}

          <div className="flex flex-col gap-2">
            <div className="text-sm text-text-2">Add a title</div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={INPUT}
                value={query}
                placeholder={kind === 'tv' ? 'Search shows' : 'Search movies'}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="flex shrink-0 gap-1.5">
                {(['movie', 'tv'] as const).map((value) => {
                  const on = kind === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      className="flex h-10 items-center rounded-lg border px-3 text-[13px]"
                      style={{
                        borderColor: on ? '#E8BC5A66' : '#2E2E36',
                        background: on ? '#E8BC5A1f' : 'transparent',
                        color: on ? '#E8BC5A' : '#85837D',
                      }}
                      onClick={() => setKind(value)}
                    >
                      {value === 'tv' ? 'TV' : 'Movies'}
                    </button>
                  );
                })}
              </div>
            </div>
            {searching ? <div className="text-[13px] text-text-3">Searching…</div> : null}
            {hits.length ? (
              <div className="overflow-hidden rounded-lg border border-line">
                {hits.map((hit) => (
                  <div key={`${hit.kind}:${hit.tmdbId}`} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">{hit.title}</div>
                      <div className="font-mono text-[11px] text-text-3">{[hit.year, hit.kind === 'tv' ? 'TV' : 'Movie'].filter(Boolean).join(' · ')}</div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      className="flex h-8 items-center rounded-md bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3 disabled:opacity-50"
                      onClick={() => { void addHit(hit); }}
                    >
                      <BusyLabel busy={busy === `add:${hit.tmdbId}`} label="Add" busyLabel="Adding" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {titles.length ? (
            <div className="max-h-[320px] overflow-auto rounded-lg border border-line">
              {titles.map((title) => {
                const href = titleHref(title);
                return (
                  <div key={title.id} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      {href ? (
                        <Link to={href} className="truncate text-sm text-text-1 hover:text-accent">{title.title}</Link>
                      ) : (
                        <div className="truncate text-sm">{title.title}</div>
                      )}
                      <div className="font-mono text-[11px] text-text-3">
                        {[title.year, title.kind === 'tv' ? 'TV' : 'Movie', href ? '' : 'Not matched'].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      className="text-[13px] text-text-3 hover:text-danger disabled:opacity-50"
                      onClick={() => { void removeTitle(title); }}
                    >
                      {busy === `rm:${title.id}` ? 'Removing…' : 'Remove'}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          <form className="flex flex-col gap-3" onSubmit={importMore}>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="text-text-2">Import more titles</span>
              <textarea
                className="min-h-[100px] rounded-lg border border-line bg-bg px-3 py-2.5 font-mono text-sm outline-none focus:border-[#4A4943]"
                value={libraryText}
                placeholder={'The Matrix (1999)\nThe Office (2005) tv'}
                onChange={(event) => setLibraryText(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 text-[13px] text-text-2">
              <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
              Replace the titles already imported from {row.name}
            </label>
            <div>
              <button
                type="submit"
                disabled={Boolean(busy) || !libraryText.trim()}
                className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3 disabled:opacity-50"
              >
                <BusyLabel busy={busy === 'sync'} label="Import" busyLabel="Importing" />
              </button>
            </div>
          </form>

          <div className="flex items-center gap-3 border-t border-line pt-4">
            {confirmOut ? (
              <>
                <span className="text-sm text-text-2">Titles only in this store leave Movies and TV. Files from a folder stay.</span>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  className="flex h-10 items-center rounded-lg bg-surface-2 px-4 text-sm font-medium text-danger hover:bg-surface-3 disabled:opacity-50"
                  onClick={() => { void signOut(); }}
                >
                  <BusyLabel busy={busy === 'out'} label="Sign out" busyLabel="Signing out" />
                </button>
                <button type="button" className="text-sm text-text-3 hover:text-text-1" onClick={() => setConfirmOut(false)}>Cancel</button>
              </>
            ) : (
              <button type="button" className="text-sm text-text-3 hover:text-danger" onClick={() => setConfirmOut(true)}>
                Sign out of {row.name}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export const ProvidersSettings = () => {
  const [rows, setRows] = useState<IProviderConnection[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void getJson<{ providers: IProviderConnection[] }>('/api/providers').then((data) => {
      if (live) setRows(data.providers);
    }).catch((err: Error) => {
      if (live) setError(err.message);
    });
    return () => { live = false; };
  }, []);

  return (
    <section>
      <div className="mb-5">
        <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Connect to Providers</h2>
        <p className="max-w-[640px] text-[14px] leading-relaxed text-text-2">
          Sign in to a store where you bought movies or shows. Kage adds those titles to Movies and TV, the same way a library folder does.
        </p>
      </div>
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      {rows ? (
        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <ProviderCard
              key={row.id}
              row={row}
              open={openId === row.id}
              onToggle={() => setOpenId((current) => (current === row.id ? null : row.id))}
              onChanged={(next) => setRows((current) => (current || []).map((item) => (item.id === next.id ? { ...item, ...next } : item)))}
            />
          ))}
        </div>
      ) : error ? null : (
        <div className="text-sm text-text-3">Loading…</div>
      )}
    </section>
  );
};
