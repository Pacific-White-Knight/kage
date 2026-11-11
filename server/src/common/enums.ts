export enum UserRole {
  ADMIN = 'admin',
  MEMBER = 'member',
}

export enum LibraryKind {
  MOVIE = 'movie',
  TV = 'tv',
  MUSIC = 'music',
  MIXED = 'mixed',
  /** Spoken audio: audiobooks, old-time radio, comedy albums (folders of ordered parts). */
  AUDIO = 'audio',
}

export enum HdrKind {
  NONE = 'none',
  HDR10 = 'hdr10',
  HLG = 'hlg',
  DOLBY_VISION = 'dolby_vision',
}

export enum ItemKind {
  MOVIE = 'movie',
  EPISODE = 'episode',
  TRACK = 'track',
  /** A part of an audio collection (audio_parts). */
  AUDIO = 'audio',
}

export enum TranscodeKind {
  HLS = 'hls',
  MP3 = 'mp3',
  REMUX = 'remux',
}

export const VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.m4v', '.avi', '.mov', '.wmv', '.ts', '.m2ts', '.webm', '.mpg', '.mpeg', '.iso',
]);

export const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.flac', '.m4a', '.m4b', '.aac', '.ogg', '.opus', '.wav', '.wma', '.aiff', '.alac', '.ape',
]);
