import type { IEpisode, IHistoryItem, IMediaFile, IPlayback, ISeason, ISeriesCard } from '@media-ninja/shared';

/** The design's `hm`: 2h 06m. */
export const hoursMinutes = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(Math.round(minutes % 60)).padStart(2, '0')}m`;

/** The design's `lft`: 2h 06m from an hour up, else 48m. */
export const minutesText = (minutes: number) => (minutes >= 60 ? hoursMinutes(minutes) : `${Math.round(minutes)}m`);

/** "31m left" from a resume point. */
export const leftText = (playback: IPlayback | null | undefined) => {
  if (!playback?.durationSeconds) return '';
  const minutes = Math.max(1, Math.round((playback.durationSeconds - playback.positionSeconds) / 60));
  return `${minutesText(minutes)} left`;
};

/** Leading punctuation and an English article don't count when sorting by title. */
export const titleSortKey = (title: string) => title
  .replace(/^[^a-z0-9À-ɏ]+/i, '')
  .replace(/^(the|a|an)\s+/i, '');

export const decadeOf = (year: number | null | undefined) => (year ? Math.floor(year / 10) * 10 : null);

/** 4K / 1080p / 720p / SD from the frame size (width counts: scope releases crop the bars). */
export const qualityOf = (width: number | null | undefined, height: number | null | undefined) => {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w && !h) return null;
  if (w >= 3200 || h >= 2000) return '4K';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  return 'SD';
};

const hdrOn = (kind: string | null | undefined) => Boolean(kind) && !['none', 'sdr'].includes(String(kind).toLowerCase());

export const hdrLabel = (kind: string | null | undefined) => {
  if (!hdrOn(kind)) return '';
  if (kind === 'dolby_vision') return 'Dolby Vision';
  if (kind === 'hdr10') return 'HDR10';
  if (kind === 'hdr10plus' || kind === 'hdr10+') return 'HDR10+';
  if (kind === 'hlg') return 'HLG';
  return String(kind).replace(/_/g, ' ').toUpperCase();
};

const hdrShort = (kind: string | null | undefined) => {
  if (!hdrOn(kind)) return '';
  if (kind === 'dolby_vision') return 'DV';
  if (kind === 'hlg') return 'HLG';
  return 'HDR';
};

/** Resolution and HDR of one file: the episode rows' badges. */
export const fileBadges = (file: IMediaFile | null | undefined) => {
  if (!file) return [];
  return [qualityOf(file.width, file.height), hdrLabel(file.hdrKind)].filter((label): label is string => Boolean(label));
};

const codecLabel = (codec: string | null | undefined) => {
  if (!codec) return '';
  const value = codec.toLowerCase();
  if (value.includes('hevc') || value.includes('h265')) return 'HEVC';
  if (value.includes('av1')) return 'AV1';
  if (value.includes('vp9')) return 'VP9';
  if (value.includes('h264') || value.includes('avc')) return 'H.264';
  return codec.toUpperCase();
};

const audioLabel = (codecs: string[]) => {
  const joined = codecs.join(' ').toLowerCase();
  if (joined.includes('atmos') || joined.includes('truehd')) return 'TrueHD';
  if (joined.includes('dts')) return 'DTS';
  if (joined.includes('eac3') || joined.includes('ec-3')) return 'DD+';
  if (joined.includes('ac3') || joined.includes('ac-3')) return 'Dolby Digital';
  return codecs[0] ? codecs[0].toUpperCase() : '';
};

const channelLabel = (layout: string | null | undefined, channels: number | null | undefined) => {
  if (layout) {
    const value = layout.toLowerCase();
    if (value === 'mono') return 'Mono';
    if (value === 'stereo') return 'Stereo';
    return layout.replace(/\(side\)/i, '');
  }
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  return channels ? `${channels}ch` : '';
};

const LANGUAGES: Record<string, string> = {
  eng: 'English', en: 'English', jpn: 'Japanese', ja: 'Japanese', spa: 'Spanish', es: 'Spanish', fra: 'French', fre: 'French',
  fr: 'French', deu: 'German', ger: 'German', de: 'German', ita: 'Italian', it: 'Italian', kor: 'Korean', ko: 'Korean',
  zho: 'Chinese', chi: 'Chinese', zh: 'Chinese', por: 'Portuguese', pt: 'Portuguese', rus: 'Russian', ru: 'Russian',
  ara: 'Arabic', ar: 'Arabic', hin: 'Hindi', hi: 'Hindi',
};
const languageName = (code: string | null | undefined) => (!code || code.toLowerCase() === 'und' ? null : LANGUAGES[code.toLowerCase()] || code.toUpperCase());

export const sizeText = (bytes: number) => {
  if (!bytes) return '';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
};

export interface IPlayVersion {
  fileId: string;
  /** "4K · Dolby Vision" */
  name: string;
  /** "4K DV": on the Play button's split half. */
  short: string;
  /** "HEVC · TrueHD 7.1 · English" */
  detail: string;
  size: string;
}

/** One file as a play version (the web's playVersionFromFile). */
export const playVersionFromFile = (file: IMediaFile): IPlayVersion => {
  const quality = qualityOf(file.width, file.height) || 'Video';
  const hdr = hdrLabel(file.hdrKind);
  const short = hdrShort(file.hdrKind);
  const tracks = file.audioTracks || [];
  const languages = [...new Set(tracks.map((track) => languageName(track.language)).filter(Boolean))];
  const audio = [audioLabel(file.audioCodecs || []), channelLabel(tracks[0]?.channelLayout, tracks[0]?.channels)].filter(Boolean).join(' ');
  return {
    fileId: file.id,
    name: hdr ? `${quality} · ${hdr}` : quality,
    short: short ? `${quality} ${short}` : quality,
    detail: [codecLabel(file.videoCodec), audio, languages.join(', ')].filter(Boolean).join(' · '),
    size: sizeText(file.size),
  };
};

/** Biggest picture first, then the bigger file. */
export const filesByQuality = (files: IMediaFile[] = []) =>
  files.slice().sort((a, b) => (b.height || 0) - (a.height || 0) || b.size - a.size);

/** 0..1 through a title (0 when unstarted or finished). */
export const ratioOf = (playback: IPlayback | null | undefined) => {
  if (!playback || playback.watched || !playback.durationSeconds) return 0;
  return Math.min(1, Math.max(0, playback.positionSeconds / playback.durationSeconds));
};

/** Started and not finished: a resume point worth offering. */
export const inProgress = (playback: IPlayback | null | undefined) =>
  Boolean(playback && !playback.watched && playback.positionSeconds >= 30 && ratioOf(playback) < 0.97);

export const seasonLabel = (seasonNumber: number) => (seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}`);

export interface IEpisodeRef {
  season: ISeason;
  episode: IEpisode;
}

/** Regular seasons first, specials last. */
export const seasonsOrdered = (seasons: ISeason[] = []) =>
  [...seasons.filter((s) => s.seasonNumber > 0), ...seasons.filter((s) => s.seasonNumber === 0)];

/** The episode Play continues from: one in progress, else the first unwatched, else the first. */
export const nextUp = (seasons: ISeason[] = []): IEpisodeRef | null => {
  const all = seasons
    .filter((season) => season.seasonNumber > 0)
    .flatMap((season) => season.episodes.map((episode) => ({ season, episode })))
    .filter(({ episode }) => episode.files.length);
  return all.find(({ episode }) => inProgress(episode.playback))
    || all.find(({ episode }) => !episode.playback.watched)
    || all[0]
    || null;
};

/** TV status from the list card's counts. */
export const showStatus = (show: ISeriesCard): 'unwatched' | 'progress' | 'watched' => {
  const episodes = show.episodeCount || 0;
  const seen = episodes - (show.unwatchedCount || 0);
  if (seen <= 0) return 'unwatched';
  if (seen >= episodes) return 'watched';
  return 'progress';
};

/** "2019–", "2019–2023" or "2019" (ended the year it started). */
export const showYears = (show: ISeriesCard) => {
  if (!show.year) return '';
  const ended = /ended|cancel/i.test(show.status || '');
  if (ended && show.endYear) return show.endYear === show.year ? String(show.year) : `${show.year}–${show.endYear}`;
  return `${show.year}–`;
};

export const seasonsText = (count: number) => `${count} ${count === 1 ? 'season' : 'seasons'}`;

/** Continue watching card meta: "48m left" or "S2 · E4 · Woe's Hollow". */
export const continueMeta = (item: IHistoryItem) => {
  if (item.itemKind === 'episode' && item.seasonNumber != null) {
    return [`S${item.seasonNumber}`, `E${item.episodeNumber}`, item.episodeTitle || ''].filter(Boolean).join(' · ');
  }
  return leftText(item.playback);
};
