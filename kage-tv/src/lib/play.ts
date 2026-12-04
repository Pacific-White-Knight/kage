import type { IHistoryItem, IMediaFile, IPlayback } from '@media-ninja/shared';
import { go } from '../app/router';

/** Where to start: the resume point, unless it's near the start or the title was finished. */
export const resumeAt = (playback: IPlayback | null | undefined) => {
  if (!playback || playback.watched) return 0;
  const { positionSeconds: pos, durationSeconds: dur } = playback;
  if (pos < 30 || (dur > 0 && pos > dur - 60)) return 0;
  return pos;
};

/** Part-way watched (0–1), or null when not started / finished. */
export const progressOf = (playback: IPlayback | null | undefined) => {
  if (!playback || playback.watched || !playback.durationSeconds) return null;
  const p = playback.positionSeconds / playback.durationSeconds;
  return p > 0.01 && p < 0.97 ? p : null;
};

/** The file to play by default: the biggest picture, then the biggest file. */
export const bestFile = (files: IMediaFile[] | undefined) => (
  [...(files ?? [])].sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || b.size - a.size)[0] ?? null
);

/** "HDR10", "Dolby Vision", "HLG", or '' for SDR (the server stores 'none'). */
export const hdrName = (kind: string | null | undefined) => {
  if (!kind || kind === 'none' || kind === 'sdr') return '';
  if (kind === 'dolby_vision') return 'Dolby Vision';
  return kind.toUpperCase();
};

/** "4K · HDR10 · 62.4 GB" for a version picker; `short` drops the size and SDR ("4K · HDR10", "720p"). */
export const fileLabel = (file: IMediaFile, short = false) => {
  const h = file.height ?? 0;
  const res = h >= 2000 ? '4K' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h ? `${h}p` : '';
  const hdr = hdrName(file.hdrKind) || (short ? '' : 'SDR');
  const gb = !short && file.size ? `${(file.size / 1e9).toFixed(1)} GB` : '';
  return [res, hdr, gb].filter(Boolean).join(' · ');
};

export const playFile = (target: { fileId: string; itemKind: 'movie' | 'episode' | 'recording'; itemId: string; title: string; subtitle?: string; start?: number }) => {
  go('player', { kind: 'file', ...target });
};

/** Continue watching: play from where it stopped (the detail page when there's no file). */
export const playHistory = (item: IHistoryItem) => {
  if (!item.fileId) {
    if (item.itemKind === 'movie') go('movie', { id: item.itemId });
    else if (item.seriesId) go('show', { id: item.seriesId });
    return;
  }
  const kind = item.itemKind === 'episode' ? 'episode' : item.itemKind === 'recording' ? 'recording' : 'movie';
  playFile({
    fileId: item.fileId,
    itemKind: kind,
    itemId: item.itemId,
    title: item.title,
    subtitle: item.itemKind === 'episode' ? [item.seasonNumber != null ? `S${item.seasonNumber} E${item.episodeNumber}` : '', item.episodeTitle].filter(Boolean).join(' · ') : item.subtitle,
    start: resumeAt(item.playback),
  });
};

export const playLive = (channelId: string) => go('player', { kind: 'live', channelId });
