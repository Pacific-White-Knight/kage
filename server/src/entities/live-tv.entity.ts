import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A live TV channel list (livetv.service): an M3U playlist with an XMLTV guide, or a built-in
 * free service whose channels come from its guide (streamTemplate).
 */
@Entity('live_tv_sources')
export class LiveTvSource {
  @PrimaryColumn('text') id: string;
  @Column('text') name: string;
  @Column('text', { nullable: true }) playlistUrl: string | null;
  @Column('text', { nullable: true }) guideUrl: string | null;
  /** Stream address of a guide channel, {id} standing for its guide id. */
  @Column('text', { nullable: true }) streamTemplate: string | null;
  @Column('boolean', { default: true }) enabled: boolean;
  @Column('integer', { default: 0 }) sortOrder: number;
  @Column('integer', { default: 0 }) channelCount: number;
  @Column('integer', { default: 0 }) programCount: number;
  @Column('datetime', { nullable: true }) refreshedAt: Date | null;
  @Column('text', { nullable: true }) error: string | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** A source's channel. Its id comes from the source and the stream, so it survives refreshes. */
@Entity('live_tv_channels')
@Index(['sourceId'])
export class LiveTvChannel {
  @PrimaryColumn('text') id: string;
  @Column('text') sourceId: string;
  @Column('text') name: string;
  @Column('text', { nullable: true }) number: string | null;
  @Column('text', { nullable: true }) logo: string | null;
  @Column('text', { nullable: true }) groupTitle: string | null;
  /** Guide channel id (tvg-id), or null when the guide has none for it. */
  @Column('text', { nullable: true }) guideId: string | null;
  @Column('text') streamUrl: string;
  @Column('text', { nullable: true }) userAgent: string | null;
  @Column('text', { nullable: true }) referrer: string | null;
  /** Order in its source's playlist / guide. */
  @Column('integer', { default: 0 }) position: number;
  /** Left out of the guide (an admin hid it); kept across refreshes. */
  @Column('boolean', { default: false }) hidden: boolean;
}

/** What's on: the guide's programs from a little before now to two days ahead. */
@Entity('live_tv_programs')
@Index(['channelId', 'start'])
@Index(['sourceId'])
export class LiveTvProgram {
  @PrimaryGeneratedColumn() id: number;
  @Column('text') sourceId: string;
  @Column('text') channelId: string;
  /** Epoch ms. */
  @Column('integer') start: number;
  @Column('integer') stop: number;
  @Column('text') title: string;
  @Column('text', { nullable: true }) subtitle: string | null;
  @Column('text', { nullable: true }) description: string | null;
  @Column('text', { nullable: true }) category: string | null;
  @Column('text', { nullable: true }) image: string | null;
  @Column('text', { nullable: true }) episode: string | null;
}

/** A user's favorite channel (the Live page's star). */
@Entity('live_tv_favorites')
export class LiveTvFavorite {
  @PrimaryColumn('text') userId: string;
  @PrimaryColumn('text') channelId: string;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
}
