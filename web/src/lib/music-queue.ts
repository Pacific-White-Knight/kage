import { IQueueItem } from '../store/music';
import { IAlbumCard, IMusicTrack, ITrack } from '../types';

const idle = (duration: number | null) => ({
  positionSeconds: 0,
  durationSeconds: duration || 0,
  watched: false,
  updatedAt: null as string | null,
});

export const musicTrackAsTrack = (track: IMusicTrack): ITrack => ({
  id: track.id,
  title: track.title,
  trackNumber: track.trackNumber,
  discNumber: track.discNumber,
  duration: track.duration,
  artistName: track.artistName,
  artistId: track.artistId,
  albumId: track.albumId,
  genre: track.genre,
  coverUrl: track.coverUrl,
  coverColor: track.coverColor,
  loudness: track.loudness,
  peak: track.peak,
  files: [],
  playback: idle(track.duration),
});

export const trackAsQueue = (track: IMusicTrack, album?: IAlbumCard | null): IQueueItem => ({
  track: musicTrackAsTrack(track),
  album: album || {
    id: track.albumId,
    title: track.albumTitle,
    year: track.albumYear ?? null,
    artistName: track.artistName,
    coverUrl: track.coverUrl,
    coverColor: track.coverColor,
  },
});
