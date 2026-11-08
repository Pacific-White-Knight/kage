import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn, Unique } from 'typeorm';

/** A hearted track ("Liked tracks" playlist in the app). */
@Entity('track_likes')
@Unique(['userId', 'trackId'])
export class TrackLike {
  @PrimaryColumn('text') id: string;
  @Column('text') userId: string;
  @Column('text') trackId: string;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** A user's 1–5 star rating for a track (same control as movies/TV, stored per profile). */
@Entity('track_ratings')
@Unique(['userId', 'trackId'])
export class TrackRating {
  @PrimaryColumn('text') id: string;
  @Column('text') userId: string;
  @Column('text') trackId: string;
  @Column('integer') stars: number;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** One listen, reported by the app's audio engine (feeds Jump back in, Popular, Rediscover). */
@Entity('music_plays')
@Index(['userId', 'playedAt'])
@Index(['trackId'])
export class MusicPlay {
  @PrimaryColumn('text') id: string;
  @Column('text') userId: string;
  @Column('text') trackId: string;
  @Column('text') albumId: string;
  @Column('datetime') playedAt: Date;
  @Column('real', { default: 0 }) playedSeconds: number;
  @Column('boolean', { default: false }) completed: boolean;
  @Column('text', { nullable: true }) deviceName: string | null;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

@Entity('playlists')
export class Playlist {
  @PrimaryColumn('text') id: string;
  @Column('text') userId: string;
  @Column('text') name: string;
  @Column('text', { nullable: true }) description: string | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

@Entity('playlist_tracks')
@Index(['playlistId', 'position'])
export class PlaylistTrack {
  @PrimaryColumn('text') id: string;
  @Column('text') playlistId: string;
  @Column('text') trackId: string;
  @Column('integer') position: number;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** Lyrics per track: from the file's tags or LRCLIB. source '' = looked, found nothing (re-checked later). */
@Entity('track_lyrics')
export class TrackLyrics {
  @PrimaryColumn('text') trackId: string;
  /** LRC text ("[mm:ss.xx] line") when time-synced. */
  @Column('text', { nullable: true }) synced: string | null;
  @Column('text', { nullable: true }) plain: string | null;
  @Column('boolean', { default: false }) instrumental: boolean;
  /** 'tags' | 'lrclib' | '' (nothing found) */
  @Column('text', { default: '' }) source: string;
  @Column('datetime', { default: () => "datetime('now')" }) fetchedAt: Date;
}

/** Similar artists in this library (from Deezer's related artists), best first. */
@Entity('artist_similar')
@Index(['artistId', 'rank'])
export class ArtistSimilar {
  @PrimaryColumn('text') id: string;
  @Column('text') artistId: string;
  @Column('text') similarArtistId: string;
  @Column('integer') rank: number;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** When an artist's similar artists were last looked up (and the external id found). */
@Entity('artist_external')
export class ArtistExternal {
  @PrimaryColumn('text') artistId: string;
  @Column('text', { nullable: true }) deezerId: string | null;
  @Column('datetime', { default: () => "datetime('now')" }) similarFetchedAt: Date;
  /** Artist photo from Deezer, under the images dir (`music-artists/<artistId>/photo.jpg`); null = none. */
  @Column('text', { nullable: true }) photoPath: string | null;
  /** When the photo was looked up (null = not yet, so it's fetched once). */
  @Column('datetime', { nullable: true }) photoFetchedAt: Date | null;
  /** Matching rules version the lookup used; older rows are looked up again. */
  @Column('integer', { nullable: true }) matchVersion: number | null;
}
