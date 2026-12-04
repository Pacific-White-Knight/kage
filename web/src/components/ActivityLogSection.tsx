import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { deleteJson, getJson } from '../api';
import { IActivityEntry, IActivityLevel, IActivityLog } from '../types';

type FilterLevel = 'all' | 'info' | 'warn' | 'error';

const LEVELS: Array<{ id: FilterLevel; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'info', label: 'Info' },
  { id: 'warn', label: 'Warn' },
  { id: 'error', label: 'Error' },
];

const LEVEL_COLOR: Record<IActivityLevel, string> = {
  debug: '#85837D',
  info: '#8FB3E3',
  warn: '#E8BC5A',
  error: '#FF6369',
};

/** Live events are applied at most this often, so a burst of logging can't re-render per event. */
const FLUSH_MS = 200;
const MAX_ROWS = 4000;

export const ActivityLogSection = () => {
  const [entries, setEntries] = useState<IActivityEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [level, setLevel] = useState<FilterLevel>('all');
  const [query, setQuery] = useState('');
  const [live, setLive] = useState(true);
  const [copied, setCopied] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxHeight, setBoxHeight] = useState<number | null>(null);
  const stick = useRef(true);

  // The table reaches down to the app's bottom padding (more of it while the music bar shows), so
  // the page itself doesn't scroll: only the log does. Settings takes 40px off that padding
  // (-mb-10 on the Activity log), leaving a small gap.
  useLayoutEffect(() => {
    const node = box.current;
    let page: HTMLElement | null = node?.parentElement ?? null;
    while (page && !/(auto|scroll)/.test(getComputedStyle(page).overflowY)) page = page.parentElement;
    if (!node || !page) return undefined;
    const area = page;
    const fit = () => {
      const pad = parseFloat(getComputedStyle(area).paddingBottom) || 0;
      const top = node.getBoundingClientRect().top + area.scrollTop;
      const bottom = area.getBoundingClientRect().bottom;
      setBoxHeight(Math.max(240, Math.floor(bottom - top - Math.max(0, pad - 40))));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await getJson<IActivityLog>('/api/logs?limit=2000');
        if (!active) return;
        setEntries(data.entries);
        setTotal(data.total);
      } catch {
        /* ignore */
      }
    };
    void load();
    let pending: IActivityEntry[] = [];
    let timer: number | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = [];
      if (!batch.length) return;
      setEntries((prev) => {
        const lastId = prev.length ? prev[prev.length - 1].id : 0;
        const fresh = batch.filter((entry) => entry.id > lastId);
        if (!fresh.length) return prev;
        const next = prev.concat(fresh);
        return next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next;
      });
      setTotal((n) => n + batch.length);
    };
    const source = new EventSource('/api/logs/stream');
    source.onmessage = (event) => {
      try {
        pending.push(JSON.parse(event.data) as IActivityEntry);
        if (timer === null) timer = window.setTimeout(flush, FLUSH_MS);
      } catch {
        /* ignore */
      }
    };
    source.onerror = () => { void load(); };
    return () => {
      active = false;
      source.close();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (level !== 'all' && entry.level !== level) return false;
      if (q && !`${entry.source} ${entry.message}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, level, query]);

  // Only the rows near the viewport are in the page; heights are measured as they render
  // (messages wrap and stack traces span lines).
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 37,
    overscan: 12,
    getItemKey: (index) => visible[index].id,
  });

  useLayoutEffect(() => {
    if (!live || !stick.current || !visible.length) return;
    virtualizer.scrollToIndex(visible.length - 1, { align: 'end' });
  }, [visible, live, virtualizer]);

  const counts = useMemo(() => ({
    all: entries.length,
    info: entries.filter((entry) => entry.level === 'info').length,
    warn: entries.filter((entry) => entry.level === 'warn').length,
    error: entries.filter((entry) => entry.level === 'error').length,
  }), [entries]);

  const onScroll = () => {
    const node = scroller.current;
    if (!node) return;
    stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
  };

  const clear = async () => {
    await deleteJson('/api/logs');
    setEntries([]);
    setTotal(0);
  };

  const copyVisible = async () => {
    const text = visible.map((entry) => `${clock(entry.at)}  ${entry.level.toUpperCase().padEnd(5)}  ${entry.source}  ${entry.message}`).join('\n');
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Activity log</h2>
          <p className="text-[14px] text-text-2">
            Live server activity: scans, scheduled tasks, ffmpeg, and errors. In production it starts with recent history from server.log, so earlier runs and crashes show up too.
          </p>
        </div>
        <span className="font-mono text-xs text-text-3">{total} event{total === 1 ? '' : 's'}</span>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
          {LEVELS.map((item) => {
            const on = level === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                style={{ background: on ? '#26262D' : 'transparent', color: on ? '#F2F0EB' : '#A8A6A0' }}
                onClick={() => setLevel(item.id)}
              >
                {item.label}
                <span className="font-mono text-[11px] text-text-3">{counts[item.id]}</span>
              </button>
            );
          })}
        </div>
        <div className="flex h-[38px] min-w-[160px] flex-[1_1_220px] items-center gap-2 rounded-lg border border-line bg-surface-1 px-3">
          <span className="text-[13px] text-text-3">⌕</span>
          <input
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            value={query}
            placeholder="Filter by source or message"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="flex h-[38px] items-center rounded-lg border border-line px-3 text-[13px] font-medium"
          style={{ color: live ? '#3DD68C' : '#A8A6A0' }}
          onClick={() => {
            setLive((on) => {
              const next = !on;
              if (next) stick.current = true;
              return next;
            });
          }}
        >
          {live ? '● Live' : 'Paused'}
        </button>
        <button type="button" className="flex h-[38px] items-center rounded-lg border border-line px-3 text-[13px] font-medium hover:bg-surface-2" onClick={() => { void copyVisible(); }}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="flex h-[38px] items-center rounded-lg border border-line px-3 text-[13px] font-medium hover:bg-surface-2" onClick={() => { void clear(); }}>
          Clear
        </button>
      </div>

      <div ref={box} className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface-1" style={{ height: boxHeight ?? undefined }}>
        <div className="grid shrink-0 grid-cols-[88px_56px_132px_minmax(0,1fr)] items-center gap-3 border-b border-line px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-text-3">
          <span>Time</span>
          <span>Level</span>
          <span>Source</span>
          <span>Message</span>
        </div>
        <div ref={scroller} className="activity-log min-h-0 flex-1 overflow-auto" onScroll={onScroll}>
          {visible.length ? (
            <div style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((row) => {
                const entry = visible[row.index];
                return (
                  <div
                    key={row.key}
                    ref={virtualizer.measureElement}
                    data-index={row.index}
                    className={`grid grid-cols-[88px_56px_132px_minmax(0,1fr)] items-start gap-3 px-4 py-2 ${row.index < visible.length - 1 ? 'border-b border-line' : ''}`}
                    style={{ position: 'absolute', top: row.start, left: 0, right: 0 }}
                  >
                    <span className="font-mono text-[12px] tabular-nums text-text-3" title={new Date(entry.at).toLocaleString()}>{clock(entry.at)}</span>
                    <span className="font-mono text-[11px] font-medium uppercase tracking-wide" style={{ color: LEVEL_COLOR[entry.level] }}>
                      {entry.level}
                    </span>
                    <span className="truncate font-mono text-[12px] text-text-2" title={entry.source}>{entry.source}</span>
                    <pre className="m-0 whitespace-pre-wrap break-all font-mono text-[12px] text-text-1">{entry.message}</pre>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-4 py-10 text-center text-sm text-text-3">
              {entries.length ? 'Nothing matches this filter.' : 'No events yet. Run a scan or a scheduled task.'}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

const clock = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  // Entries from earlier runs (read from server.log) can be from another day.
  if (date.toDateString() !== new Date().toDateString()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  const second = String(date.getSeconds()).padStart(2, '0');
  return `${hour}:${minute}:${second}`;
};
