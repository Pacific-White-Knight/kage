import type { IMediaFile } from '@media-ninja/shared';
import { router } from 'expo-router';

export interface IPlayTarget {
  fileId: string;
  itemKind: 'movie' | 'episode';
  itemId: string;
  /** Seconds into the file. */
  start?: number;
}

/** Opens the full-screen player. */
export const playOpen = ({ fileId, itemKind, itemId, start = 0 }: IPlayTarget) => {
  router.push({ pathname: '/play', params: { fileId, itemKind, itemId, start: String(Math.floor(start)) } });
};

const CODEC_NAMES: Record<string, string> = {
  hevc: 'HEVC', h265: 'HEVC', h264: 'H.264', avc: 'H.264', av1: 'AV1', vp9: 'VP9', mpeg4: 'MPEG-4',
  dts: 'DTS', truehd: 'TrueHD', eac3: 'E-AC-3', ac3: 'AC-3', aac: 'AAC', flac: 'FLAC', opus: 'Opus', mp3: 'MP3',
};
const codecName = (codec: string | null | undefined) => (codec ? CODEC_NAMES[codec.toLowerCase()] || codec.toUpperCase() : '');

/** "2160p · HEVC · HDR10 · TrueHD": what's in the file, for the detail pages. */
export const fileSummary = (file: IMediaFile | null | undefined) => {
  if (!file) return '';
  const hdr = file.hdrKind && !['sdr', 'none'].includes(file.hdrKind.toLowerCase()) ? file.hdrKind.toUpperCase() : '';
  return [
    file.height ? `${file.height}p` : '',
    codecName(file.videoCodec),
    hdr,
    codecName(file.audioCodecs?.[0]),
  ].filter(Boolean).join(' · ');
};

/** ExoPlayer's MIME type for an audio track, as a name people know. */
export const audioMimeName = (mime: string | null) => {
  switch (mime) {
    case 'audio/vnd.dts': return 'DTS';
    case 'audio/vnd.dts.hd': return 'DTS-HD';
    case 'audio/vnd.dts.uhd': return 'DTS:X';
    case 'audio/true-hd': return 'TrueHD';
    case 'audio/eac3': return 'E-AC-3';
    case 'audio/eac3-joc': return 'Dolby Atmos (E-AC-3)';
    case 'audio/ac3': return 'AC-3';
    default: return mime || 'unknown';
  }
};
