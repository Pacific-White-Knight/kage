import type { IAlbumCard, IAudioCollection, IAudioPart, IMusicTrack, ITrack } from '@media-ninja/shared';
import { api } from '../app/session';
import { IQueueItem } from '../player/audio';

/** Turning library tracks and audio parts into the audio engine's queue items. */

export const albumTrackItem = (t: ITrack, album: Pick<IAlbumCard, 'id' | 'title' | 'artistName' | 'artistId' | 'coverUrl'>): IQueueItem => ({
  id: t.id,
  kind: 'track',
  title: t.title,
  artist: t.artistName || album.artistName,
  album: album.title,
  cover: t.coverUrl || album.coverUrl,
  duration: t.duration || 0,
  src: api.audioUrl(t.id),
  albumId: t.albumId || album.id,
  artistId: t.artistId || album.artistId,
});

export const musicTrackItem = (t: IMusicTrack): IQueueItem => ({
  id: t.id,
  kind: 'track',
  title: t.title,
  artist: t.artistName,
  album: t.albumTitle,
  cover: t.coverUrl,
  duration: t.duration || 0,
  src: api.audioUrl(t.id),
  albumId: t.albumId,
  artistId: t.artistId,
});

export const partItem = (p: IAudioPart, c: Pick<IAudioCollection, 'id' | 'title' | 'author' | 'coverUrl'>, startAt?: number): IQueueItem => ({
  id: p.id,
  kind: 'part',
  title: p.title,
  artist: c.author || c.title,
  album: c.title,
  cover: c.coverUrl,
  duration: p.duration || 0,
  src: api.audioPartUrl(p.id),
  collectionId: c.id,
  startAt: startAt ?? (p.playback && !p.playback.watched && p.playback.positionSeconds > 5 ? p.playback.positionSeconds : undefined),
});

/** Total seconds → "48 min" / "2 hr 5 min". */
export const totalLength = (seconds: number) => {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
};
