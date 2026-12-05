import type { ILiveTvChannel, ILiveTvProgram } from '@kage/shared';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { tint } from '../lib/art';
import { dayLabel, minutes, timeOfDay } from '../lib/format';
import { playLive } from '../lib/play';
import { useQuery } from '../lib/query';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { lastTuned, setLastTuned, takeGuideFocus } from '../player/live';
import { useLiveSession } from '../player/LiveSession';
import { ChannelTile } from '../ui/ChannelTile';
import { F, useFocusedKey } from '../ui/Focusable';
import { ActionRow, Sheet, useHints } from '../ui/overlays';
import { EqLoader } from '../ui/EqLoader';
import { Chip, Loading } from '../ui/parts';
import { PAD } from '../ui/layout';
import { looksLikeEpisode, useRecordings } from './live-recordings';
import { ScreenProps } from './types';

const PPM = 10;
const SLOT = 30 * 60_000;
const SPAN_MIN = 240;
const ROW_H = 92;
const COL_W = 232;
const TRACK_W = SPAN_MIN * PPM;
/** Rows drawn above and below the visible ones (the rest are spacers). */
const BUFFER = 10;
const VISIBLE_ROWS = 5;
const RED = '#FF6369';

/** One guide cell: a program, or a channel without guide data (program null). */
interface ICell {
  channel: ILiveTvChannel;
  program: ILiveTvProgram | null;
}

// Programs loaded this visit (kept between visits; dropped when the guide or the window changes).
const progCache = { key: '', map: new Map<string, ILiveTvProgram[]>(), loading: new Set<string>() };
let filterKept = 'all';

const cellKey = (channelId: string, program: ILiveTvProgram | null) => `${channelId}|${program ? program.start : 'none'}`;

/** What's on as the channel list says, until the guide rows load. */
const fromNow = (c: ILiveTvChannel): ILiveTvProgram | null => (c.now ? {
  start: c.now.start, stop: c.now.stop, title: c.now.title, headline: c.now.headline, muted: c.now.muted,
  subtitle: null, desc: null, category: null, image: null, episode: null, secondary: null,
} : null);

const useNow = () => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
};

type Recordings = ReturnType<typeof useRecordings>;

const recTag = (mark: ReturnType<Recordings['markOf']>) => {
  if (mark.conflict) return { text: 'Conflict', bg: '#2A1416', fg: '#FFB3B5' };
  if (mark.recording) return { text: 'Recording', bg: '#1C1C21', fg: 'var(--tx)' };
  if (mark.on) return { text: mark.series ? 'Series scheduled' : 'Scheduled', bg: '#1C1C21', fg: 'var(--tx)' };
  if (mark.series) return { text: 'Series', bg: '#1C1C21', fg: 'var(--tx)' };
  return null;
};

/** Top: the focused program (or what the tuned channel is showing) and the preview tile. */
const Panel = ({ cells, fallback, tuned, recordings, now }: { cells: Map<string, ICell>; fallback: ICell | null; tuned: ILiveTvChannel | null; recordings: Recordings; now: number }) => {
  const key = useFocusedKey();
  const cell = (key && cells.get(key)) || fallback;
  const p = cell?.program ?? null;
  const ch = cell?.channel ?? null;
  const on = p ? p.start <= now && p.stop > now : false;
  const mark = ch && p ? recordings.markOf(ch.id, p) : null;
  const tag = mark ? recTag(mark) : null;
  const tunedNow = tuned?.now;
  // The channel you came back from carries on here; until its picture shows, the placeholder.
  const session = useLiveSession();
  const playing = Boolean(tuned && session.channelId === tuned.id && session.ctl.state === 'playing');
  const tuning = Boolean(tuned && session.channelId === tuned.id && session.ctl.state === 'tuning');
  return (
    <div style={{ position: 'absolute', left: 'var(--pad)', right: 'var(--pad)', top: 120, height: 340, display: 'flex', gap: 56 }}>
      <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', paddingTop: 8 }}>
        {ch ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <ChannelTile channel={ch} width={96} height={54} radius={8} fontSize={18} />
              <span className="t3 ellip" style={{ fontSize: 22 }}>{ch.number ? `${ch.number} · ` : ''}{ch.name}</span>
              {tag ? (
                <span className="mono" style={{ height: 32, padding: '0 12px', borderRadius: 6, background: tag.bg, color: tag.fg, fontSize: 17, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span className="dot" style={{ background: RED }} />{tag.text}
                </span>
              ) : null}
            </div>
            <h1 className="display ellip" style={{ margin: '22px 0 0', fontSize: 64, lineHeight: 1, letterSpacing: '-0.025em', opacity: p?.muted ? 0.75 : 1 }}>
              {p ? p.headline || p.title : ch.name}
            </h1>
            {p?.secondary ? <div className="t2 ellip" style={{ marginTop: 12, fontSize: 28 }}>{p.secondary}</div> : null}
            {p ? (
              <div className="mono t3" style={{ marginTop: 18, display: 'flex', alignItems: 'center', gap: 20, fontSize: 22 }}>
                <span>{`${dayLabel(p.start)} · ${timeOfDay(p.start, false)} – ${timeOfDay(p.stop)}`}</span>
                {on ? (
                  <div style={{ width: 180, height: 6, borderRadius: 3, background: 'var(--line)' }}>
                    <div style={{ width: `${Math.min(100, ((now - p.start) / (p.stop - p.start)) * 100)}%`, height: '100%', borderRadius: 3, background: 'var(--gold)' }} />
                  </div>
                ) : null}
                <span>{on ? `${Math.max(1, Math.round((p.stop - now) / 60_000))} min left` : p.start > now ? `Starts in ${minutes(Math.round((p.start - now) / 60_000)) || '1 min'}` : 'Ended'}</span>
                {p.category ? <span style={{ border: '1.5px solid #4A4943', borderRadius: 6, padding: '2px 10px', color: 'var(--tx)' }}>{p.category}</span> : null}
              </div>
            ) : <div className="t3" style={{ marginTop: 18, fontSize: 22 }}>No guide information for this channel.</div>}
            {p?.desc ? <p className="t3 clamp2" style={{ margin: '18px 0 0', fontSize: 24, lineHeight: 1.45, maxWidth: 980 }}>{p.desc}</p> : null}
          </>
        ) : null}
      </div>
      <F
        k="preview"
        className="focus-ring"
        onOk={() => { if (tuned) playLive(tuned.id); }}
        style={{ flex: '0 0 auto', width: 576, height: 340, border: '8px solid transparent', borderRadius: 18, display: 'flex' }}
      >
        <div ref={session.dockRef} style={{ flex: 1, borderRadius: 12, overflow: 'hidden', position: 'relative', background: playing ? 'transparent' : tuned ? `radial-gradient(120% 100% at 70% 30%,oklch(0.42 0.07 ${(tuned.name.length * 37) % 360}) 0%,oklch(0.2 0.04 ${(tuned.name.length * 37 + 40) % 360}) 70%,#050506 100%)` : tint('live'), outline: '1px solid #ffffff14', outlineOffset: -1 }}>
          {tuning ? <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: session.ctl.started ? '#00000059' : undefined }}><EqLoader size={64} /></div> : null}
          {tuned ? <div style={{ position: 'absolute', right: 16, top: 16 }}><ChannelTile channel={tuned} width={120} height={68} radius={8} fontSize={20} /></div> : null}
          <div style={{ position: 'absolute', left: 16, top: 16, display: 'flex', gap: 8 }}>
            <span className="badge live"><span className="dot" />LIVE</span>
          </div>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '40px 18px 14px', background: 'linear-gradient(0deg,#000000d9,#00000000)', color: 'var(--tx)', display: 'flex', alignItems: 'center', gap: 10, fontSize: 20, minWidth: 0 }}>
            <span style={{ opacity: 0.75, flexShrink: 0 }}>Watch</span>
            <span className="ellip" style={{ fontWeight: 600 }}>{tuned ? tunedNow?.headline || tunedNow?.title || tuned.name : ''}</span>
          </div>
        </div>
      </F>
    </div>
  );
};

/** The program sheet: watch, record this airing, record the series. */
const ProgramSheet = ({ cell, recordings, now, onClose }: { cell: ICell; recordings: Recordings; now: number; onClose: () => void }) => {
  const { channel: ch, program: p } = cell;
  if (!p) return null;
  const on = p.start <= now && p.stop > now;
  const mark = recordings.markOf(ch.id, p);
  const name = p.headline || p.title;
  const recActive = Boolean(mark.rec && (mark.rec.status === 'scheduled' || mark.rec.status === 'recording'));
  const episode = looksLikeEpisode(p);
  const actions = [
    ...(on ? [{ k: 'sa-watch', label: 'Watch now', run: () => { setLastTuned(ch.id); playLive(ch.id); } }] : []),
    {
      k: 'sa-rec',
      dot: !recActive,
      label: recActive ? (mark.recording ? 'Stop recording' : 'Cancel recording') : on ? 'Record now' : 'Record this episode',
      note: !recActive && !on ? timeOfDay(p.start) : '',
      run: () => { void recordings.toggle(ch.id, p, name); onClose(); },
    },
    ...(episode ? [{
      k: 'sa-ser',
      label: mark.series ? 'Stop recording series' : 'Record series',
      note: mark.series ? '' : `New episodes on ${ch.name}`,
      run: () => { void recordings.seriesToggle(ch.id, p, name); onClose(); },
    }] : []),
    { k: 'sa-close', label: 'Close', run: onClose },
  ];
  return (
    <Sheet onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <ChannelTile channel={ch} width={112} height={64} radius={8} fontSize={20} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <span className="t3 ellip" style={{ fontSize: 22 }}>{ch.name}</span>
          <span className="mono t3" style={{ fontSize: 20 }}>{`${dayLabel(p.start)} · ${timeOfDay(p.start, false)} – ${timeOfDay(p.stop)}`}</span>
        </div>
      </div>
      <h2 className="display clamp2" style={{ margin: '8px 0 0', fontSize: 52, lineHeight: 1.05 }}>{name}</h2>
      {p.secondary ? <div className="t2" style={{ fontSize: 26 }}>{p.secondary}</div> : null}
      {p.desc ? <p className="t3 clamp3" style={{ margin: 0, fontSize: 22, lineHeight: 1.45 }}>{p.desc}</p> : null}
      {mark.conflict && recordings.conflictMessage ? (
        <div style={{ padding: '16px 20px', borderRadius: 12, background: '#2A1416', color: '#FFB3B5', fontSize: 20, lineHeight: 1.4 }}>{recordings.conflictMessage}</div>
      ) : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
        {actions.map((a, i) => <ActionRow key={a.k} k={a.k} auto={i === 0} label={a.label} note={'note' in a ? a.note : undefined} dot={'dot' in a ? a.dot : false} onOk={a.run} />)}
      </div>
    </Sheet>
  );
};

export const LiveScreen = ({ params }: ScreenProps<'live'>) => {
  const channels = useQuery('live:channels', () => api.liveChannels(), { staleMs: 60_000 });
  const recordings = useRecordings();
  const now = useNow();
  const [filter, setFilterState] = useState(filterKept);
  const [sheet, setSheet] = useState<ICell | null>(null);
  const [target] = useState(() => params?.focusKey ?? takeGuideFocus());
  const start = useMemo(() => Math.floor(Date.now() / SLOT) * SLOT, []);
  const end = start + SPAN_MIN * 60_000;
  const gridRef = useRef<HTMLDivElement>(null);
  const [, bump] = useState(0);

  const all = channels.data?.channels ?? [];
  const shown = useMemo(() => all.filter((c) => !c.hidden), [all]);
  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    shown.forEach((c) => { if (c.group) counts.set(c.group, (counts.get(c.group) ?? 0) + 1); });
    return counts.size > 1 ? Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([g]) => g) : [];
  }, [shown]);
  const hasFavorites = shown.some((c) => c.favorite);
  const activeFilter = filter === 'fav' ? (hasFavorites ? 'fav' : 'all') : filter.startsWith('g:') && !groups.includes(filter.slice(2)) ? 'all' : filter;
  const list = useMemo(() => shown.filter((c) => (
    activeFilter === 'all' ? true : activeFilter === 'fav' ? c.favorite : c.group === activeFilter.slice(2)
  )), [shown, activeFilter]);

  const targetChannel = target ? target.slice(0, target.lastIndexOf('|')) : null;
  const tunedId = lastTuned();
  const tuned = list.find((c) => c.id === tunedId) ?? shown.find((c) => c.id === tunedId) ?? list[0] ?? null;
  const anchorIndex = Math.max(0, list.findIndex((c) => c.id === (targetChannel ?? tuned?.id)));

  // Rows drawn: around the visible ones (and the focused one).
  const [range, setRange] = useState<[number, number]>(() => [Math.max(0, anchorIndex - BUFFER), anchorIndex + VISIBLE_ROWS + BUFFER]);
  const rowsRef = useRef(list);
  rowsRef.current = list;
  const centerOn = useCallback((row: number) => {
    setRange((prev) => {
      const next: [number, number] = [Math.max(0, row - BUFFER), row + VISIBLE_ROWS + BUFFER];
      return prev[0] === next[0] && prev[1] === next[1] ? prev : next;
    });
  }, []);
  useEffect(() => focus.subscribe((key) => {
    if (!key || !key.includes('|')) return;
    const id = key.slice(0, key.lastIndexOf('|'));
    const row = rowsRef.current.findIndex((c) => c.id === id);
    if (row < 0) return;
    setRange((prev) => (row < prev[0] + 3 || row > prev[1] - 3 ? [Math.max(0, row - BUFFER), row + VISIBLE_ROWS + BUFFER] : prev));
  }), []);
  const onScroll = () => {
    const el = gridRef.current;
    if (el) centerOn(Math.floor(el.scrollTop / ROW_H));
  };

  // Guide rows for the drawn channels, 120 a request.
  const cacheKey = `${channels.data?.guideVersion ?? ''}|${start}`;
  if (progCache.key !== cacheKey) {
    progCache.key = cacheKey;
    progCache.map = new Map();
    progCache.loading = new Set();
  }
  const drawn = list.slice(range[0], range[1] + 1);
  const drawnIds = drawn.map((c) => c.id).join(',');
  useEffect(() => {
    const missing = drawn.map((c) => c.id).filter((id) => !progCache.map.has(id) && !progCache.loading.has(id));
    if (!missing.length) return;
    const key = progCache.key;
    for (let i = 0; i < missing.length; i += 120) {
      const ids = missing.slice(i, i + 120);
      ids.forEach((id) => progCache.loading.add(id));
      api.livePrograms(ids, start - 3 * 3_600_000, end).then((res) => {
        if (progCache.key !== key) return;
        ids.forEach((id) => {
          progCache.map.set(id, res[id] ?? []);
          progCache.loading.delete(id);
        });
        bump((n) => n + 1);
      }).catch(() => {
        ids.forEach((id) => progCache.loading.delete(id));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawnIds, cacheKey]);

  // Cells by key (the panel and the record key look them up).
  const cells = new Map<string, ICell>();
  const rowCells = (c: ILiveTvChannel): ICell[] => {
    const loaded = progCache.map.get(c.id);
    const progs = loaded ?? (fromNow(c) ? [fromNow(c)!] : []);
    const inWindow = progs.filter((p) => p.stop > start && p.start < end);
    const out: ICell[] = inWindow.length ? inWindow.map((p) => ({ channel: c, program: p })) : [{ channel: c, program: null }];
    out.forEach((cell) => cells.set(cellKey(c.id, cell.program), cell));
    return out;
  };
  const rows = drawn.map((c) => ({ channel: c, cells: rowCells(c) }));
  const tunedCell = tuned ? (rowCells(tuned).find((x) => x.program && x.program.start <= now && x.program.stop > now) ?? rowCells(tuned)[0]) : null;
  const autoKey = target ?? (tunedCell ? cellKey(tunedCell.channel.id, tunedCell.program) : null);

  const setFilter = (next: string) => {
    filterKept = next;
    setFilterState(next);
    if (gridRef.current) {
      gridRef.current.scrollTop = 0;
      gridRef.current.scrollLeft = 0;
    }
    setRange([0, VISIBLE_ROWS + BUFFER]);
  };

  // Land on the requested cell (the player's Guide button) when it draws.
  useLayoutEffect(() => {
    if (target) focus.focusKey(target);
  }, [target]);

  const openCell = (cell: ICell) => {
    const p = cell.program;
    if (!p || p.start <= Date.now()) {
      setLastTuned(cell.channel.id);
      playLive(cell.channel.id);
      return;
    }
    setSheet(cell);
  };

  useAction((action) => {
    if (sheet || action !== 'record') return false;
    const cell = focus.key ? cells.get(focus.key) : null;
    if (cell?.program && cell.program.stop > Date.now()) void recordings.toggle(cell.channel.id, cell.program, cell.program.headline || cell.program.title);
    return true;
  });
  useHints(sheet ? [['OK', 'Select'], ['Back', 'Close']] : [['OK', 'Watch / Options'], ['R', 'Record'], ['Back', 'Menu']]);

  if (channels.loading) return <Loading />;
  if (!shown.length) {
    return (
      <div className="under-nav">
        <div className="empty" style={{ paddingTop: 80 }}>
          {channels.error ? `Couldn't load the guide: ${channels.error}` : 'No live TV channels yet. Add a channel source in Kage’s settings on a computer.'}
        </div>
      </div>
    );
  }

  const nowX = COL_W + ((now - start) / 60_000) * PPM;
  const slots = Array.from({ length: SPAN_MIN / 30 }, (_, i) => start + i * SLOT);
  const filters: Array<[string, string]> = [['all', 'All channels'], ...(hasFavorites ? [['fav', 'Favorites'] as [string, string]] : []), ...groups.map((g) => [`g:${g}`, g] as [string, string])];

  return (
    <div className="layer">
      <Panel cells={cells} fallback={tunedCell} tuned={tuned} recordings={recordings} now={now} />

      <div style={{ position: 'absolute', left: 'var(--pad)', right: 'var(--pad)', top: 476, height: 56, display: 'flex', alignItems: 'center', gap: 12 }}>
        {filters.map(([k, label]) => <Chip key={k} k={`gf-${k}`} on={activeFilter === k} onOk={() => setFilter(k)}>{label}</Chip>)}
        <F k="open-recs" onOk={() => go('recordings')} style={{ marginLeft: 'auto', height: 52, padding: '0 20px 0 24px', borderRadius: 26, background: 'var(--s2)', display: 'flex', alignItems: 'center', gap: 12, fontSize: 22, fontWeight: 500, flexShrink: 0 }}>
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: RED }} />
          Recordings
          <span className="mono" style={{ minWidth: 30, height: 30, padding: '0 8px', borderRadius: 15, background: 'var(--bg)', color: 'var(--tx)', fontSize: 17, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{recordings.activeCount}</span>
        </F>
      </div>

      <div ref={gridRef} data-scroll="xy" data-sl={COL_W} data-st="48" data-pad="0" onScroll={onScroll} style={{ position: 'absolute', left: 'var(--pad)', right: 0, top: 548, bottom: 72, overflow: 'hidden' }}>
        <div style={{ position: 'relative', width: COL_W + TRACK_W + PAD, height: 48 + list.length * ROW_H }}>
          <div style={{ position: 'sticky', top: 0, zIndex: 4, height: 48, display: 'flex', background: 'var(--bg)' }}>
            <div className="mono" style={{ position: 'sticky', left: 0, zIndex: 5, width: COL_W, flexShrink: 0, background: 'var(--bg)', fontSize: 20, color: 'var(--gold)', display: 'flex', alignItems: 'center' }}>{dayLabel(start)}</div>
            {slots.map((t, i) => (
              <div key={t} className="mono t3" style={{ width: 300, flexShrink: 0, fontSize: 20, display: 'flex', alignItems: 'center', borderLeft: '1.5px solid var(--line)', paddingLeft: 12 }}>{timeOfDay(t, i === 0)}</div>
            ))}
          </div>
          <div style={{ height: range[0] * ROW_H }} />
          {rows.map(({ channel: c, cells: rowList }) => (
            <div key={c.id} style={{ display: 'flex', height: ROW_H }}>
              <div style={{ position: 'sticky', left: 0, zIndex: 3, width: COL_W, flexShrink: 0, background: 'var(--bg)', display: 'flex', alignItems: 'center', gap: 14, paddingRight: 20 }}>
                <div style={{ width: 4, height: 52, borderRadius: 2, background: c.id === tuned?.id ? 'var(--gold)' : 'transparent' }} />
                <ChannelTile channel={c} width={176} height={76} fontSize={24} />
              </div>
              <div style={{ position: 'relative', width: TRACK_W, flexShrink: 0 }}>
                {rowList.map((cell) => {
                  const p = cell.program;
                  const k = cellKey(c.id, p);
                  const a = p ? Math.max(p.start, start) : start;
                  const b = p ? Math.min(p.stop, end) : end;
                  const w = ((b - a) / 60_000) * PPM - 8;
                  const on = p ? p.start <= now && p.stop > now : true;
                  const mark = p ? recordings.markOf(c.id, p) : null;
                  const title = p ? p.headline || p.title : c.name;
                  const sub = p?.secondary ?? (p ? '' : 'No guide information');
                  return (
                    <F
                      key={k}
                      k={k}
                      auto={k === autoKey}
                      onOk={() => openCell(cell)}
                      style={{ position: 'absolute', top: 6, bottom: 6, left: ((a - start) / 60_000) * PPM, width: Math.max(w, 16), borderRadius: 10, background: on ? 'var(--s2)' : 'var(--s1)', boxShadow: mark?.conflict ? `inset 0 0 0 2px ${RED}` : 'none', padding: w < 60 ? '0 8px' : '0 18px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4, overflow: 'hidden', minWidth: 0 }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        {mark?.on || mark?.recording ? <span style={{ width: 10, height: 10, borderRadius: '50%', background: RED, flexShrink: 0, boxShadow: '0 0 0 2px #0B0B0D' }} /> : null}
                        <span className="ellip" style={{ fontSize: w < 140 ? 19 : 23, fontWeight: 600, opacity: p?.muted || !p ? 0.7 : 1 }}>{w < 40 ? '' : title}</span>
                      </div>
                      {sub && w > 230 ? <span className="ellip" style={{ fontSize: 19, opacity: 0.7 }}>{sub}</span> : null}
                    </F>
                  );
                })}
              </div>
            </div>
          ))}
          {now >= start && now < end ? (
            <>
              <div style={{ position: 'absolute', top: 0, height: 48, left: nowX, width: 3, marginLeft: -1.5, background: 'var(--gold)', zIndex: 6, pointerEvents: 'none', borderRadius: 2 }} />
              <div style={{ position: 'absolute', top: 48, bottom: 0, left: nowX, width: 2, marginLeft: -1, background: '#E8BC5A40', zIndex: 2, pointerEvents: 'none' }} />
            </>
          ) : null}
        </div>
      </div>

      {sheet ? <ProgramSheet cell={sheet} recordings={recordings} now={now} onClose={() => setSheet(null)} /> : null}
    </div>
  );
};
