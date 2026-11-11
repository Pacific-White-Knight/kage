import { IAudioCollection, IAudioCollectionDetail, IAudioLibrary, IAudioPart, IAudioProgress } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useLibrary } from '@/lib/data';
import { IDownloadButton, downloadPercent } from '@/lib/downloads';
import { useNav } from '@/lib/nav';
import { IPlaySource, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';
import { AudioEngine, IAudioLocalProgress, IEngineQueueItem } from '@modules/audio-engine';

/**
 * Audio libraries (audiobooks, old-time radio, comedy) on the phone: collections of parts in
 * order. Online they come from the server; downloaded ones are also saved on the phone, so they
 * can be browsed offline. Progress is saved natively while playing (AudioProgress.kt) and merged
 * over the server's answer when it's newer, so pages are right even before the server has it.
 */

export const audioKeys = {
  all: ['audio'] as const,
  library: (offline: boolean) => ['audio', 'library', offline] as const,
  collection: (id: string, offline: boolean) => ['audio', 'collection', id, offline] as const,
};

/** Under this many seconds in, a part counts as not started. */
const STARTED_SECONDS = 5;

/** Where to pick a collection up and how far along it is (the server's rule, for merged data). */
export const audioProgressOf = (parts: IAudioPart[]): IAudioProgress => {
  let playedCount = 0;
  let remaining = 0;
  let lastPlayedAt = 0;
  let inProgress: { part: IAudioPart; at: number } | null = null;
  let lastFinished: { index: number; at: number } | null = null;
  parts.forEach((part, index) => {
    const state = part.playback;
    const at = state ? new Date(state.updatedAt).getTime() : 0;
    if (state) lastPlayedAt = Math.max(lastPlayedAt, at);
    if (state?.watched) {
      playedCount += 1;
      if (!lastFinished || at > lastFinished.at) lastFinished = { index, at };
      return;
    }
    const position = state && state.positionSeconds >= STARTED_SECONDS ? state.positionSeconds : 0;
    remaining += Math.max(0, (part.duration || 0) - position);
    if (position && (!inProgress || at > inProgress.at)) inProgress = { part, at };
  });
  const current = inProgress as { part: IAudioPart; at: number } | null;
  const finished = lastFinished as { index: number; at: number } | null;
  let resume: IAudioProgress['resume'] = null;
  if (current && (!finished || current.at >= finished.at)) {
    resume = { partId: current.part.id, position: current.part.playback?.positionSeconds || 0 };
  } else {
    const from = finished ? finished.index + 1 : 0;
    const next = parts.slice(from).find((part) => !part.playback?.watched) || parts.find((part) => !part.playback?.watched);
    if (next) resume = { partId: next.id, position: next.playback?.positionSeconds || 0 };
  }
  return {
    playedCount,
    remaining: Math.round(remaining),
    lastPlayedAt: lastPlayedAt ? new Date(lastPlayedAt).toISOString() : null,
    resume,
    started: lastPlayedAt > 0,
    finished: parts.length > 0 && playedCount === parts.length,
  };
};

/** The phone's saved positions over the server's, where they're newer. */
const withLocal = (detail: IAudioCollectionDetail, local: Record<string, IAudioLocalProgress>): IAudioCollectionDetail => {
  let changed = false;
  const parts = detail.parts.map((part) => {
    const mine = local[part.id];
    if (!mine) return part;
    const serverAt = part.playback ? new Date(part.playback.updatedAt).getTime() : 0;
    if (mine.at <= serverAt) return part;
    changed = true;
    return { ...part, playback: { positionSeconds: mine.positionSeconds, watched: mine.watched, updatedAt: new Date(mine.at).toISOString() } };
  });
  return changed ? { ...detail, parts, progress: audioProgressOf(parts) } : detail;
};

const localFor = (detail: IAudioCollectionDetail) =>
  AudioEngine.audioProgress(detail.parts.map((part) => part.id)).catch(() => ({} as Record<string, IAudioLocalProgress>));

const savedCollection = async (id: string): Promise<IAudioCollectionDetail | null> => {
  const json = await AudioEngine.dlAudioCollection(id).catch(() => null);
  if (!json) return null;
  try {
    return JSON.parse(json) as IAudioCollectionDetail;
  } catch {
    return null;
  }
};

/** Every collection with this profile's progress; offline: the downloaded ones. */
export const useAudioLibrary = (enabled = true) => {
  const api = useApi();
  const { offline } = useLibrary();
  return useQuery({
    queryKey: audioKeys.library(offline),
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<IAudioLibrary> => {
      if (!offline) {
        try {
          return await api.audioLibrary();
        } catch (error) {
          // Server gone: fall through to the downloaded ones.
          const saved = await AudioEngine.dlAudioCollections().catch(() => [] as string[]);
          if (!saved.length) throw error;
        }
      }
      const texts = await AudioEngine.dlAudioCollections().catch(() => [] as string[]);
      const collections: IAudioCollection[] = [];
      for (const text of texts) {
        try {
          const detail = withLocal(JSON.parse(text) as IAudioCollectionDetail, {});
          const merged = withLocal(detail, await localFor(detail));
          collections.push(merged);
        } catch {
          /* unreadable copy: skip */
        }
      }
      const continueIds = collections
        .filter((row) => row.progress.started && !row.progress.finished)
        .sort((a, b) => String(b.progress.lastPlayedAt).localeCompare(String(a.progress.lastPlayedAt)))
        .map((row) => row.id);
      return { collections, continueIds };
    },
  });
};

/** One collection with its parts; the downloaded copy when offline or the server can't be reached. */
export const useAudioCollection = (id: string | undefined) => {
  const api = useApi();
  const { offline } = useLibrary();
  return useQuery({
    queryKey: audioKeys.collection(id || '', offline),
    enabled: !!id,
    queryFn: async (): Promise<IAudioCollectionDetail & { offlineCopy?: boolean }> => {
      let detail: (IAudioCollectionDetail & { offlineCopy?: boolean }) | null = null;
      if (!offline) {
        try {
          detail = await api.audioCollection(id as string);
        } catch (error) {
          detail = await savedCollection(id as string);
          if (!detail) throw error;
          detail = { ...detail, offlineCopy: true };
        }
      } else {
        detail = await savedCollection(id as string);
        if (!detail) throw new Error('Not downloaded');
        detail = { ...detail, offlineCopy: true };
      }
      return { ...withLocal(detail, await localFor(detail)), offlineCopy: detail.offlineCopy };
    },
  });
};

/** Queue items for a collection's parts (the engine plays and saves them as Audio parts). */
export const audioItems = (detail: IAudioCollectionDetail, downloaded: boolean): IEngineQueueItem[] => detail.parts.map((part) => ({
  id: part.id,
  kind: 'audio',
  title: part.title,
  artist: detail.author || detail.groupTitle || detail.title,
  album: detail.title,
  albumId: detail.id,
  artistId: null,
  coverPath: detail.coverUrl,
  durationMs: part.duration ? Math.round(part.duration * 1000) : null,
  downloaded,
}));

/** Where Continue starts: the saved spot, else the first part. */
export const audioResumePoint = (detail: IAudioCollectionDetail) => {
  const resume = detail.progress.resume;
  const index = resume ? Math.max(0, detail.parts.findIndex((part) => part.id === resume.partId)) : 0;
  return { index, position: resume ? resume.position : 0 };
};

/** Plays a collection from a part (or where you left off). */
export const useAudioPlay = () => {
  const player = usePlayer();
  const { downloads } = useLibrary();
  const { flash } = useUi();
  return useCallback(async (detail: IAudioCollectionDetail, from?: { index: number; position?: number }) => {
    if (!detail.parts.length) return;
    const downloaded = downloads.some((d) => d.key === `audio:${detail.id}` && d.state === 'done');
    const at = from || (detail.progress.finished ? { index: 0, position: 0 } : audioResumePoint(detail));
    const source: IPlaySource = { kind: 'Audio', name: detail.title, nav: { type: 'audio', id: detail.id } };
    try {
      const started = await player.playTracks(audioItems(detail, downloaded), at.index, source, { positionMs: Math.round((at.position || 0) * 1000) });
      if (!started) flash('Not downloaded');
    } catch {
      flash('Couldn’t start playback');
    }
  }, [player, downloads, flash]);
};

/** Reloads audio pages (after playing, marking played, coming back online). */
export const useAudioRefresh = () => {
  const client = useQueryClient();
  return useCallback(() => { void client.invalidateQueries({ queryKey: audioKeys.all }); }, [client]);
};

/** Download button for a collection page (same states as albums'). */
export const useAudioDownloadButton = (detail: IAudioCollectionDetail | undefined): IDownloadButton => {
  const { downloads, wifiOnly, offline } = useLibrary();
  const { flash } = useUi();
  const nav = useNav();
  const key = detail ? `audio:${detail.id}` : '';
  const download = detail ? downloads.find((d) => d.key === key) : undefined;
  const status: IDownloadButton['status'] = !download ? 'none'
    : download.state === 'done' ? 'done'
      : download.state === 'failed' ? 'failed'
        : 'busy';

  const onPress = useCallback(() => {
    if (!detail) return;
    if (status === 'done') {
      void AudioEngine.dlRemove(key).then(() => flash('Removed download')).catch(() => {});
    } else if (status === 'busy' || status === 'failed') {
      nav.goTab('downloads');
    } else {
      // Saved without anyone's progress: that's merged in from the phone and the server.
      const copy = { ...detail, parts: detail.parts.map((part) => ({ ...part, playback: null })) };
      delete (copy as { offlineCopy?: boolean }).offlineCopy;
      void AudioEngine.dlEnqueueAudio(
        detail.id,
        detail.title,
        detail.coverUrl,
        detail.parts.map((part) => part.id),
        detail.parts.map((part) => part.size || 0),
        JSON.stringify({ ...copy, progress: audioProgressOf(copy.parts) }),
      )
        .then(() => flash(offline ? 'Will download when you’re back online' : wifiOnly ? 'Added to downloads (Wi-Fi only)' : 'Added to downloads'))
        .catch(() => flash('Couldn’t start the download'));
    }
  }, [detail, status, key, flash, nav, wifiOnly, offline]);

  return {
    status,
    label: download?.state === 'paused' ? 'II' : download ? `${downloadPercent(download)}%` : '',
    active: download?.state === 'downloading',
    onPress,
    actionLabel: status === 'done' ? 'Remove download' : status === 'none' ? 'Download' : 'View download',
  };
};

/** "Part 12 of 37 · 6 hr 10 min left", "Finished", or the parts and length when not started. */
export const audioProgressText = (collection: IAudioCollection) => {
  const { progress, partCount, duration } = collection;
  const hours = (seconds: number) => {
    const minutes = Math.max(1, Math.round(seconds / 60));
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  };
  if (progress.finished) return 'Finished';
  if (!progress.started) return [partCount > 1 ? `${partCount} parts` : '', duration ? hours(duration) : ''].filter(Boolean).join(' · ');
  return [`${progress.playedCount} of ${partCount} played`, progress.remaining ? `${hours(progress.remaining)} left` : ''].filter(Boolean).join(' · ');
};
