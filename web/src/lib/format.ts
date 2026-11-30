import { IMediaFile, IMovieCard, IPlayVersion } from '../types';

/**
 * Sort title: leading punctuation and a leading English article are ignored, so "The Sopranos"
 * sorts (and files under the letter) S, "The Beatles" B, "'Allo 'Allo!" A.
 */
export const titleSortKey = (title: string) => title
  .replace(/^[^a-z0-9À-ɏ]+/i, '')
  .replace(/^(the|a|an)\s+/i, '');

export const titleLetter = (title: string) => {
  const c = (titleSortKey(title)[0] || '').toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
};

export const TITLE_LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];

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

export const timeLeftLabel = (position: number, duration: number) => {
  const left = Math.max(0, duration - position);
  if (!left) return '';
  const minutes = Math.max(1, Math.round(left / 60));
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}h ${String(m).padStart(2, '0')}m left`;
  }
  return `${minutes}m left`;
};

export const sizeLabel = (bytes: number) => {
  if (!bytes) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
};

export const bytesLabel = (bytes: number) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return sizeLabel(bytes) || `${bytes} B`;
};

export const relativeTimeLabel = (iso: string | null | undefined) => {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const sec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (sec < 45) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'yesterday';
  return `${Math.floor(hours / 24)} d ago`;
};

export const etaLabel = (seconds: number | null | undefined) => {
  if (!seconds || seconds <= 0) return '';
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    const m = Math.max(1, Math.ceil((seconds % 3600) / 60));
    return `About ${h} h ${m} min left`;
  }
  return `About ${Math.max(1, Math.ceil(seconds / 60))} min left`;
};

export const speedLabel = (bytesPerSecond: number) => {
  if (!bytesPerSecond || bytesPerSecond < 512) return 'Idle';
  return `${bytesLabel(bytesPerSecond)}/s`;
};

export const qualityFromHeight = (height: number | null | undefined) => {
  if (!height) return null;
  if (height >= 2160) return '4K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  return `${height}p`;
};

export const avatarColor = (name: string) => {
  const palette = ['#E8BC5A', '#6E9BD6', '#3DD68C', '#C47C6A', '#9B8AFB'];
  const sum = [...name].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return palette[sum % palette.length];
};

export const avatarOn = (color: string) => (color === '#E8BC5A' ? '#1A1200' : '#0B0B0D');

export const progressRatio = (position: number, duration: number, watched?: boolean) => {
  if (watched) return 1;
  if (!duration) return 0;
  return Math.min(1, Math.max(0, position / duration));
};

export const qualityMeta = (quality?: string | null, hdr?: string | null) => {
  if (quality && hdr) return `${quality} ${hdr}`;
  return quality || hdr || '';
};

export const dateLong = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
};

export const dateShort = (iso?: string | Date | null) => {
  if (!iso) return '';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export const titleHue = (title: string) => [...title].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 360;

// Step the display size down as titles get longer; text-wrap:balance evens out the lines.
export const SCORE_TONES: Record<string, { bg: string; fg: string }> = {
  IMDb: { bg: '#E8BC5A', fg: '#1A1200' },
  TMDB: { bg: '#3B8F8A', fg: '#FFFFFF' },
  RT: { bg: '#C9423A', fg: '#FFFFFF' },
  Audience: { bg: '#C9423A', fg: '#FFFFFF' },
  Metacritic: { bg: '#3A7D44', fg: '#FFFFFF' },
};

export const scoreTone = (src: string) => SCORE_TONES[src] || { bg: '#26262D', fg: '#FFFFFF' };

export const titleScoreChips = (score?: number | null) => {
  if (!score) return [] as Array<{ src: string; value: string; tip: string }>;
  return [{ src: 'TMDB', value: `${Math.round(score * 10)}%`, tip: 'TMDB user score' }];
};

export const titleSizeFor = (title: string) => (
  title.length > 50 ? 'clamp(28px,3.2vw,40px)' : 'clamp(32px,3.8vw,48px)'
);

export const posterTone = (title: string, chroma = 0.06, light = 0.40) => {
  const h = titleHue(title);
  return `linear-gradient(160deg, oklch(${light} ${chroma} ${h}), oklch(${light - 0.18} ${chroma * 0.7} ${h + 20}))`;
};

export const postPlayGlow = (title: string) => {
  const h = titleHue(title);
  return `radial-gradient(60% 50% at 30% 40%, oklch(0.30 0.06 ${h} / 0.45), transparent)`;
};

export const heroBackdrop = (title: string, kind: 'movie' | 'tv' = 'movie') => {
  const h = titleHue(title);
  if (kind === 'tv') {
    return `radial-gradient(120% 100% at 75% 30%, oklch(0.48 0.05 ${h}) 0%, oklch(0.24 0.03 ${h + 20}) 55%, #0B0B0D 100%)`;
  }
  return `radial-gradient(120% 100% at 75% 30%, oklch(0.55 0.09 ${h}) 0%, oklch(0.3 0.06 ${h - 15}) 50%, #0B0B0D 100%)`;
};

export const audioLabel = (codecs: string[]) => {
  const joined = codecs.join(' ').toLowerCase();
  if (joined.includes('atmos') || joined.includes('truehd')) return 'Atmos';
  if (joined.includes('dts')) return 'DTS';
  if (joined.includes('eac3') || joined.includes('ec-3')) return 'DD+';
  if (joined.includes('ac3') || joined.includes('ac-3')) return 'Dolby Digital';
  return codecs[0] || '';
};

const LANG_NAMES: Record<string, string> = {
  eng: 'English', en: 'English',
  jpn: 'Japanese', ja: 'Japanese', jp: 'Japanese',
  spa: 'Spanish', es: 'Spanish',
  fra: 'French', fre: 'French', fr: 'French',
  deu: 'German', ger: 'German', de: 'German',
  ita: 'Italian', it: 'Italian',
  kor: 'Korean', ko: 'Korean',
  zho: 'Chinese', chi: 'Chinese', zh: 'Chinese', cmn: 'Chinese',
  por: 'Portuguese', pt: 'Portuguese',
  rus: 'Russian', ru: 'Russian',
  ara: 'Arabic', ar: 'Arabic',
  hin: 'Hindi', hi: 'Hindi',
};

export const languageName = (code?: string | null) => {
  if (!code || code.toLowerCase() === 'und') return null;
  return LANG_NAMES[code.toLowerCase()] || code.toUpperCase();
};

export const channelLabel = (layout?: string | null, channels?: number | null) => {
  if (layout) {
    const value = layout.toLowerCase();
    if (value === 'mono') return 'Mono';
    if (value === 'stereo') return 'Stereo';
    return layout.replace(/\(side\)/i, '');
  }
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  if (channels) return `${channels}ch`;
  return '';
};

export const audioTrackLabel = (track: { language?: string | null; title?: string | null; index: number }) => {
  return languageName(track.language) || track.title || `Audio ${track.index + 1}`;
};

export const audioTrackSub = (track: {
  language?: string | null;
  title?: string | null;
  codec?: string | null;
  channels?: number | null;
  channelLayout?: string | null;
}) => {
  const lang = languageName(track.language);
  const parts: string[] = [];
  if (track.title && track.title !== lang) parts.push(track.title);
  const channels = channelLabel(track.channelLayout, track.channels);
  if (channels) parts.push(channels);
  if (track.codec) parts.push(track.codec.toUpperCase());
  return parts.join(' · ');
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

const EDITION_RULES: Array<[RegExp, string]> = [
  [/\bIMAX\s*Enhanced\b/i, 'IMAX Enhanced'],
  [/\bIMAX\b/i, 'IMAX'],
  [/\bDirector'?s\s*Cut\b/i, "Director's Cut"],
  [/\bExtended(?:\s*(?:Cut|Edition))?\b/i, 'Extended'],
  [/\bTheatrical(?:\s*Cut)?\b/i, 'Theatrical'],
  [/\bUnrated\b/i, 'Unrated'],
  [/\bUltimate\s*Cut\b/i, 'Ultimate Cut'],
  [/\bSpecial\s*Edition\b/i, 'Special Edition'],
  [/\bOpen\s*Matte\b/i, 'Open Matte'],
];

const DIRECT_VIDEO = new Set(['h264', 'avc1', 'vp9', 'av1']);
const DIRECT_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis']);
const DIRECT_CONTAINER = new Set(['.mp4', '.m4v', '.webm']);
const HEVC_CODECS = new Set(['hevc', 'h265', 'h.265']);

export const editionFromName = (basename: string) => {
  const raw = basename.replace(/\.[^.]+$/, '').replace(/[._]/g, ' ');
  const hit = EDITION_RULES.find(([pattern]) => pattern.test(raw));
  return hit?.[1] || '';
};

export const hdrLabel = (kind?: string | null) => {
  if (!kind || kind === 'none') return '';
  if (kind === 'dolby_vision') return 'Dolby Vision';
  if (kind === 'hdr10') return 'HDR10';
  if (kind === 'hlg') return 'HLG';
  return kind.replace(/_/g, ' ').toUpperCase();
};

export const hdrShort = (kind?: string | null) => {
  if (!kind || kind === 'none') return '';
  if (kind === 'dolby_vision') return 'DV';
  if (kind === 'hdr10') return 'HDR';
  if (kind === 'hlg') return 'HLG';
  return '';
};

const hevcSupported = () => {
  if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported) return false;
  return MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"')
    || MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"');
};

export const fileCanDirectPlay = (file: IMediaFile) => {
  if (file.hdrKind && file.hdrKind !== 'none') return false;
  const dot = file.basename.lastIndexOf('.');
  const ext = dot >= 0 ? file.basename.slice(dot).toLowerCase() : '';
  if (!DIRECT_CONTAINER.has(ext)) return false;
  const video = (file.videoCodec || '').toLowerCase();
  if (video && !DIRECT_VIDEO.has(video) && !(hevcSupported() && HEVC_CODECS.has(video))) return false;
  const audio = file.audioCodecs || [];
  if (audio.length && !audio.some((codec) => DIRECT_AUDIO.has(codec.toLowerCase()))) return false;
  const host = typeof window === 'undefined' ? '' : window.location.hostname;
  if (host.startsWith('100.') && (file.height || 0) > 720) return false;
  return true;
};

export const filesByQuality = (files: IMediaFile[] = []) => (
  files.slice().sort((a, b) => (b.height || 0) - (a.height || 0) || b.size - a.size)
);

/** Part-watched (and not marked watched): Play resumes where it stopped. */
export const movieResumes = (movie: IMovieCard) => Boolean(movie.playback && movie.playback.positionSeconds > 8 && !movie.watched);

/** The player link for a movie: the given version (default the best one), resuming if part-watched. */
export const moviePlayTo = (movie: IMovieCard, file: IMediaFile | undefined = filesByQuality(movie.files)[0]) => {
  if (!file) return null;
  return movieResumes(movie) ? `/play/${file.id}?start=${Math.floor(movie.playback?.positionSeconds || 0)}` : `/play/${file.id}`;
};

export const preferredFileId = (files: IMediaFile[] = []) => filesByQuality(files)[0]?.id || '';

export const playVersionFromFile = (file: IMediaFile): IPlayVersion => {
  const quality = qualityFromHeight(file.height) || 'Video';
  const hdr = hdrLabel(file.hdrKind);
  const shortHdr = hdrShort(file.hdrKind);
  const tracks = file.audioTracks || [];
  const langs = [...new Set(tracks.map((track) => languageName(track.language)).filter(Boolean))];
  const channels = channelLabel(tracks[0]?.channelLayout, tracks[0]?.channels);
  const audio = [audioLabel(file.audioCodecs), channels].filter(Boolean).join(' ');
  return {
    id: file.id,
    name: hdr ? `${quality} · ${hdr}` : quality,
    short: shortHdr ? `${quality} ${shortHdr}` : quality,
    edition: editionFromName(file.basename),
    detail: [codecLabel(file.videoCodec), audio || null, langs.join(', ') || null].filter(Boolean).join(' · '),
    size: sizeLabel(file.size),
    direct: fileCanDirectPlay(file),
  };
};

