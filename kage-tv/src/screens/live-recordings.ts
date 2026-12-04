import type { ILiveTvRecording, ILiveTvRecordings, ILiveTvSeriesRule } from '@media-ninja/shared';
import { useCallback, useEffect, useMemo } from 'react';
import { api } from '../app/session';
import { timeOfDay } from '../lib/format';
import { setCached, useQuery } from '../lib/query';
import { toast } from '../ui/overlays';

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
  rec: ILiveTvRecording | null;
  series: ILiveTvSeriesRule | null;
  on: boolean;
  recording: boolean;
  conflict: boolean;
}

const NO_MARK: IRecordMark = { rec: null, series: null, on: false, recording: false, conflict: false };
const KEY = 'live:recordings';
const RED = '#FF6369';
const GREY = '#85837D';

export const conflictText = (data: ILiveTvRecordings) => {
  const first = data.recordings.filter((rec) => rec.conflict).sort((a, b) => (a.conflict?.at ?? 0) - (b.conflict?.at ?? 0))[0];
  if (!first?.conflict) return null;
  return `${first.conflict.count} recordings overlap at ${timeOfDay(first.conflict.at)}. You can record ${data.limit} at once, so cancel or skip one.`;
};

type ProgramRef = { start: number; title: string };

/** Recordings and series rules (one household's recorder), polled every 20 s, with the actions on them. */
export const useRecordings = () => {
  const query = useQuery(KEY, () => api.liveRecordings(), { staleMs: 15_000 });
  const { data, reload } = query;

  useEffect(() => {
    const timer = window.setInterval(() => { void reload(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const act = useCallback(async (work: () => Promise<ILiveTvRecordings>, message: string, dot: string, adding = false) => {
    try {
      const next = await work();
      setCached(KEY, next);
      const clash = adding ? conflictText(next) : null;
      if (clash) toast(clash, RED, 7000);
      else toast(message, dot);
    } catch (err) {
      toast(err instanceof Error ? err.message : "That didn't work", GREY);
      void reload();
    }
  }, [reload]);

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

  const markOf = useCallback((channelId: string, program: ProgramRef | null): IRecordMark => {
    if (!program) return NO_MARK;
    const rec = byAiring.get(`${channelId}|${program.start}`) ?? null;
    const series = rules.get(`${channelId}|${titleKey(program.title)}`) ?? null;
    if (!rec && !series) return NO_MARK;
    const active = rec && rec.status !== 'done' ? rec : null;
    return { rec, series, on: Boolean(active), recording: rec?.status === 'recording', conflict: Boolean(active?.conflict) };
  }, [byAiring, rules]);

  /** Record (or cancel / stop) one airing. `name`: what the toast calls it. */
  const toggle = useCallback((channelId: string, program: ProgramRef, name = program.title) => {
    const mark = markOf(channelId, program);
    if (mark.rec && (mark.rec.status === 'scheduled' || mark.rec.status === 'recording')) {
      const id = mark.rec.id;
      return act(() => api.liveRecordingCancel(id), `${mark.rec.status === 'recording' ? 'Stopped' : 'Cancelled'} ${name}`, GREY);
    }
    const now = program.start <= Date.now();
    return act(() => api.liveRecord(channelId, program.start), `${now ? 'Recording' : 'Scheduled'} ${name}`, RED, true);
  }, [act, markOf]);

  const seriesToggle = useCallback((channelId: string, program: ProgramRef, name = program.title) => {
    const { series } = markOf(channelId, program);
    if (series) return act(() => api.liveSeriesRemove(series.id), `Stopped series ${name}`, GREY);
    return act(() => api.liveSeriesAdd(channelId, program.start), `Recording new episodes of ${name}`, RED, true);
  }, [act, markOf]);

  const cancel = useCallback((rec: ILiveTvRecording) => act(() => api.liveRecordingCancel(rec.id), `${rec.status === 'recording' ? 'Stopped' : 'Cancelled'} ${rec.title}`, GREY), [act]);
  const remove = useCallback((rec: ILiveTvRecording) => act(() => api.liveRecordingDelete(rec.id), `Deleted ${rec.title}`, GREY), [act]);
  const seriesRemove = useCallback((rule: ILiveTvSeriesRule) => act(() => api.liveSeriesRemove(rule.id), `Stopped series ${rule.title}`, GREY), [act]);

  const now = Date.now();
  const active = (data?.recordings ?? []).filter((rec) => (rec.status === 'scheduled' || rec.status === 'recording') && rec.stop > now);
  return {
    data,
    loading: query.loading,
    error: query.error,
    reload,
    markOf,
    toggle,
    seriesToggle,
    cancel,
    remove,
    seriesRemove,
    limit: data?.limit ?? 0,
    /** Scheduled or recording now. */
    active,
    activeCount: active.length,
    conflictMessage: data ? conflictText(data) : null,
  };
};
