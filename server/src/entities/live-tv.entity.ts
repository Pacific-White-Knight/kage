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
  /** The guide rules (guide-rules.ts GUIDE_RULES_VERSION) its stored programs were tidied with. */
  @Column('integer', { default: 0 }) guideRules: number;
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
  /** What a guide cell shows (guide-rules.ts); the fields above stay as the guide sent them. */
  @Column('text', { default: '' }) headline: string;
  @Column('text', { nullable: true }) secondary: string | null;
  /** Nothing to tell (the channel's own name): shown dimmed. */
  @Column('boolean', { default: false }) muted: boolean;
}

/** A user's favorite channel (the Live page's star). */
@Entity('live_tv_favorites')
export class LiveTvFavorite {
  @PrimaryColumn('text') userId: string;
  @PrimaryColumn('text') channelId: string;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
}

export type LiveTvRecordingStatus = 'scheduled' | 'recording' | 'done' | 'failed' | 'skipped';
/** What a recording looks like it is (from the guide): where the organize task would put it. */
export type LiveTvRecordingKind = 'tv' | 'movie' | 'other';

/**
 * One program to record, being recorded, or recorded (livetv-recorder.ts). The guide's details are
 * copied in: programs are replaced on every guide refresh and go once they've aired.
 */
@Entity('live_tv_recordings')
@Index(['status', 'start'])
@Index(['channelId', 'start'])
export class LiveTvRecording {
  @PrimaryColumn('text') id: string;
  @Column('text') channelId: string;
  @Column('text') channelName: string;
  /** Epoch ms: the program's own times (capture adds a little padding). */
  @Column('integer') start: number;
  @Column('integer') stop: number;
  @Column('text') title: string;
  @Column('text', { nullable: true }) subtitle: string | null;
  @Column('text', { nullable: true }) description: string | null;
  @Column('text', { nullable: true }) category: string | null;
  @Column('text', { nullable: true }) image: string | null;
  @Column('text', { nullable: true }) episode: string | null;
  @Column('text', { default: 'other' }) kind: LiveTvRecordingKind;
  @Column('text', { default: 'scheduled' }) status: LiveTvRecordingStatus;
  /** The series rule that scheduled it, or null for a one-off. */
  @Column('text', { nullable: true }) seriesId: string | null;
  @Column('text', { nullable: true }) userId: string | null;
  @Column('text', { nullable: true }) filePath: string | null;
  /** The file's media_files row (in the hidden Recordings library) once it's finished. */
  @Column('text', { nullable: true }) fileId: string | null;
  @Column('integer', { default: 0 }) size: number;
  /** Epoch ms the capture began (later than `start` for a program already on). */
  @Column('integer', { nullable: true }) recordedAt: number | null;
  /** Seconds actually recorded. */
  @Column('real', { default: 0 }) duration: number;
  @Column('text', { nullable: true }) error: string | null;
  /** Where the organize task moved it (a TV or movie library), and as what. */
  @Column('text', { nullable: true }) movedTo: string | null;
  @Column('text', { nullable: true }) movedKind: 'tv' | 'movie' | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** "Record series": every airing of a title on a channel from now on. */
@Entity('live_tv_series_rules')
export class LiveTvSeriesRule {
  @PrimaryColumn('text') id: string;
  @Column('text') channelId: string;
  @Column('text') channelName: string;
  @Column('text') title: string;
  /** recorder titleKey(title): how airings are recognised. */
  @Column('text') titleKey: string;
  @Column('text', { nullable: true }) image: string | null;
  @Column('text', { nullable: true }) userId: string | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}

/** Recording settings: one row (id 1). */
@Entity('live_tv_settings')
export class LiveTvSettings {
  @PrimaryColumn('integer') id: number;
  /** Where recordings go; null: "Kage Recordings" on the drive the server runs from. */
  @Column('text', { nullable: true }) recordingsDir: string | null;
  /** Recordings at once (each is one connection to the channel's provider). */
  @Column('integer', { default: 2 }) recordingLimit: number;
}
