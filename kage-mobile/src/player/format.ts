import type { IAudioTrack, IEpisode, ISeriesCard } from '@media-ninja/shared';

import type { IVideoTrack } from './types';

/** Same labels as the desktop player (web/src/lib/format.ts). */
export const timeLabel = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const runtimeLabel = (minutes: number | null | undefined) => {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
};

export const qualityFromHeight = (height: number | null | undefined) => {
  if (!height) return null;
  if (height >= 2160) return '4K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  return `${height}p`;
};

export const hdrLabel = (kind?: string | null) => {
  if (!kind || kind === 'none') return '';
  if (kind === 'dolby_vision') return 'Dolby Vision';
  if (kind === 'hdr10') return 'HDR10';
  if (kind === 'hlg') return 'HLG';
  return kind.replace(/_/g, ' ').toUpperCase();
};

export const codecLabel = (codec?: string | null) => {
  if (!codec) return '';
  const value = codec.toLowerCase();
  if (value.includes('hevc') || value.includes('h265') || value.includes('h.265')) return 'HEVC';
  if (value.includes('av1')) return 'AV1';
  if (value.includes('vp9')) return 'VP9';
  if (value.includes('h264') || value.includes('avc')) return 'H.264';
  return codec.toUpperCase();
};

export const qualityMeta = (quality?: string | null, hdr?: string | null) => [quality, hdr].filter(Boolean).join(' · ');

const channelLabel = (channels: number | null) => {
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  if (channels === 6) return '5.1';
  if (channels === 8) return '7.1';
  if (channels) return `${channels}ch`;
  return '';
};

/** ExoPlayer's MIME type as the codec name people know. */
export const mimeCodec = (mime: string | null) => {
  switch (mime) {
    case 'audio/vnd.dts': return 'DTS';
    case 'audio/vnd.dts.hd': return 'DTS-HD';
    case 'audio/vnd.dts.uhd': return 'DTS:X';
    case 'audio/true-hd': return 'TRUEHD';
    case 'audio/eac3': return 'EAC3';
    case 'audio/eac3-joc': return 'EAC3 ATMOS';
    case 'audio/ac3': return 'AC3';
    case 'audio/mp4a-latm': return 'AAC';
    case 'audio/mpeg': return 'MP3';
    case 'audio/opus': return 'OPUS';
    case 'audio/flac': return 'FLAC';
    case 'application/x-subrip': return 'SRT';
    case 'text/x-ssa': return 'ASS';
    case 'application/pgs': return 'PGS';
    case 'text/vtt': return 'VTT';
    case 'application/vobsub': return 'VOBSUB';
    default: return mime ? (mime.split('/').pop() || mime).toUpperCase() : '';
  }
};

/** Option row label: the language, else the track's title, else "Audio 2". */
export const trackLabel = (track: IVideoTrack, index: number) =>
  track.languageName || track.label || `${track.type === 'audio' ? 'Audio' : 'Subtitles'} ${index + 1}`;

/** Option row sub line: title (when not just the language) · channels · codec. */
export const trackSub = (track: IVideoTrack) => {
  const parts: string[] = [];
  if (track.label && track.label !== track.languageName) parts.push(track.label);
  if (track.forced) parts.push('Forced');
  const channels = channelLabel(track.channels);
  if (channels) parts.push(channels);
  const codec = mimeCodec(track.mimeType);
  if (codec) parts.push(codec);
  if (!track.supported) parts.push('can’t play here');
  return parts.join(' · ');
};

const languageName = (code: string | null) => {
  if (!code || code === 'und') return '';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
};

/** The server's audio track (a conversion's audio choice): language, else its title. */
export const serverTrackLabel = (track: IAudioTrack, index: number) =>
  languageName(track.language) || track.title || `Audio ${index + 1}`;

export const serverTrackSub = (track: IAudioTrack) => {
  const parts: string[] = [];
  if (track.title && track.title !== serverTrackLabel(track, 0)) parts.push(track.title);
  const channels = channelLabel(track.channels);
  if (channels) parts.push(channels);
  if (track.codec) parts.push(track.codec.toUpperCase());
  return parts.join(' · ');
};

export const episodeMinutes =(episode?: IEpisode | null) => {
  const duration = episode?.files[0]?.duration;
  return duration ? Math.max(1, Math.round(duration / 60)) : null;
};

export const similarByGenre = (item: ISeriesCard, all: ISeriesCard[], limit = 7) => {
  const mine = new Set(item.genres || []);
  if (!mine.size) return [];
  return all
    .filter((row) => row.id !== item.id)
    .map((row) => ({ row, n: (row.genres || []).filter((g) => mine.has(g)).length }))
    .filter((hit) => hit.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((hit) => hit.row);
};
