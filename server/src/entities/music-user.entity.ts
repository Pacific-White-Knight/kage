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
