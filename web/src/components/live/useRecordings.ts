import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deleteJson, getJson, postJson } from '../../api';
import { ILiveTvRecording, ILiveTvRecordings, ILiveTvSeriesRule } from '../../types';
import { timeLabel } from './live-format';

/** As the server's guide-rules textKey: how a series rule recognises its airings. */
export const titleKey = (text: string | null | undefined) => (text ?? '')
  .normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '');

/** What the guide says a program is (as the server's recordingKindGuess): a show's episode gets "Record series". */
export const looksLikeEpisode = (program: { category: string | null; episode: string | null; subtitle: string | null; start: number; stop: number }) => {
  const category = program.category || '';
  if (/\b(movies?|films?)\b/i.test(category)) return false;
  return Boolean(program.episode || program.subtitle || /\bseries\b/i.test(category))
    || (program.stop - program.start < 75 * 60_000 && !/\b(news|sports?|music)\b/i.test(category));
};

export interface IRecordMark {
  /** The recording of this airing (scheduled, recording or recorded). */
  rec: ILiveTvRecording | null;
  /** The series rule for this title on this channel. */
  series: ILiveTvSeriesRule | null;
  /** Will be, is being or was recorded. */
  on: boolean;
  recording: boolean;
  conflict: boolean;
}

const NO_MARK: IRecordMark = { rec: null, series: null, on: false, recording: false, conflict: false };
const POLL_MS = 20_000;

const conflictText = (data: ILiveTvRecordings) => {
  const first = data.recordings.filter((rec) => rec.conflict).sort((a, b) => (a.conflict?.at ?? 0) - (b.conflict?.at ?? 0))[0];
  if (!first?.conflict) return null;
  return `${first.conflict.count} recordings overlap at ${timeLabel(first.conflict.at)}. You can record ${data.limit} at once, so cancel or skip one.`;
};

/** The Live page's recordings: what's scheduled and recorded, and the actions on them. */
export const useRecordings = () => {
  const [data, setData] = useState<ILiveTvRecordings | null>(null);
  const [toast, setToast] = useState<{ text: string; conflict: boolean } | null>(null);
  const [error, setError] = useState('');
  const toastTimer = useRef(0);

  const load = useCallback(async () => {
    try {
      setData(await getJson<ILiveTvRecordings>('/api/livetv/recordings'));
    } catch {
      /* the next poll tries again */
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, POLL_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(toastTimer.current);
    };
  }, [load]);

  const say = useCallback((text: string | null, conflict = false) => {
    window.clearTimeout(toastTimer.current);
    setToast(text ? { text, conflict } : null);
    if (text) toastTimer.current = window.setTimeout(() => setToast(null), 7000);
  }, []);

  /** An action that answers with the new state; adding something that clashes says so. */
  const act = useCallback(async (work: () => Promise<ILiveTvRecordings>, adding = false) => {
    setError('');
    try {
      const next = await work();
      setData(next);
      const clash = adding ? conflictText(next) : null;
      if (clash) say(clash, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn\'t work');
      say(err instanceof Error ? err.message : 'That didn\'t work');
      void load();
    }
  }, [load, say]);

  const byAiring = useMemo(() => {
    const map = new Map<string, ILiveTvRecording>();
    // One airing can have a finished part and a new recording: the active one counts.
    for (const rec of data?.recordings ?? []) {
      if (rec.status === 'failed') continue;
      const key = `${rec.channelId}|${rec.start}`;
      const held = map.get(key);
      if (!held || (held.status === 'done' && rec.status !== 'done')) map.set(key, rec);
    }
    return map;
  }, [data]);
  const rules = useMemo(() => {
    const map = new Map<string, ILiveTvSeriesRule>();
    for (const rule of data?.series ?? []) map.set(`${rule.channelId}|${titleKey(rule.title)}`, rule);
    return map;
  }, [data]);

  const markOf = useCallback((channelId: string, program: { start: number; title: string } | null): IRecordMark => {
    if (!program) return NO_MARK;
    const rec = byAiring.get(`${channelId}|${program.start}`) ?? null;
    const series = rules.get(`${channelId}|${titleKey(program.title)}`) ?? null;
    if (!rec && !series) return NO_MARK;
    return { rec, series, on: Boolean(rec), recording: rec?.status === 'recording', conflict: Boolean(rec?.conflict) };
  }, [byAiring, rules]);

  /** Record (or cancel / stop) one airing. */
  const toggle = useCallback((channelId: string, program: { start: number; title: string }) => {
    const mark = markOf(channelId, program);
    if (mark.rec && (mark.rec.status === 'scheduled' || mark.rec.status === 'recording')) {
      const id = mark.rec.id;
      return act(() => postJson<ILiveTvRecordings>(`/api/livetv/recordings/${id}/cancel`));
    }
    return act(() => postJson<ILiveTvRecordings>('/api/livetv/recordings', { channelId, start: program.start }), true);
  }, [act, markOf]);

  const seriesToggle = useCallback((channelId: string, program: { start: number; title: string }) => {
    const { series } = markOf(channelId, program);
    if (series) return act(() => deleteJson<ILiveTvRecordings>(`/api/livetv/series/${series.id}`));
    return act(() => postJson<ILiveTvRecordings>('/api/livetv/series', { channelId, start: program.start }), true);
  }, [act, markOf]);

  const cancel = useCallback((id: string) => act(() => postJson<ILiveTvRecordings>(`/api/livetv/recordings/${id}/cancel`)), [act]);
  const remove = useCallback((id: string) => act(() => deleteJson<ILiveTvRecordings>(`/api/livetv/recordings/${id}`)), [act]);
  const seriesRemove = useCallback((id: string) => act(() => deleteJson<ILiveTvRecordings>(`/api/livetv/series/${id}`)), [act]);

  const now = Date.now();
  const active = (data?.recordings ?? []).filter((rec) => (rec.status === 'scheduled' || rec.status === 'recording') && rec.stop > now);
  return {
    data,
    error,
    toast,
    closeToast: () => say(null),
    markOf,
    toggle,
    seriesToggle,
    cancel,
    remove,
    seriesRemove,
    reload: load,
    /** Scheduled or recording now (the Recordings tab's count). */
    activeCount: active.length,
    hasConflicts: active.some((rec) => rec.conflict),
    /** "3 recordings overlap at 9:00 PM. You can record 2 at once…" (the earliest clash). */
    conflictMessage: data ? conflictText(data) : null,
  };
};

export type Recordings = ReturnType<typeof useRecordings>;
