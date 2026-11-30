import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn, Unique } from 'typeorm';
import { Series } from './series.entity';
import { Season } from './season.entity';
import { MediaFile } from './media-file.entity';

@Entity('episodes')
@Unique(['seasonId', 'episodeNumber'])
// A show's episodes (show page, TV list counts).
@Index('IDX_episodes_series', ['seriesId'])
/** Episode → show without reading whole rows (library access, access/library-access.ts). */
@Index('IDX_episodes_access', ['id', 'seriesId'])
export class Episode {
  @PrimaryColumn('text') id: string;
  @Column('text') seriesId: string;
  @Column('text') seasonId: string;
  @Column('integer') episodeNumber: number;
  @Column('integer', { nullable: true }) tmdbId: number | null;
  @Column('text') title: string;
  @Column('text', { nullable: true }) overview: string | null;
  @Column('text', { nullable: true }) stillPath: string | null;
  /** Last time TMDB was asked for a still and had none (rechecked after a while). */
  @Column('datetime', { nullable: true }) stillCheckedAt: Date | null;
  /** 'frame' when the still was grabbed from the video (TMDB had none); null for TMDB's. */
  @Column('text', { nullable: true }) stillSource: 'frame' | null;
  /** Last attempt to grab a frame for the still (a failed one is retried after a while). */
  @Column('datetime', { nullable: true }) stillFrameTriedAt: Date | null;
  @Column('text', { nullable: true }) airDate: string | null;

  @ManyToOne(() => Series, (series) => series.episodes, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'seriesId' })
  series: Series;

  @ManyToOne(() => Season, (season) => season.episodes, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'seasonId' })
  season: Season;

  @OneToMany(() => MediaFile, (file) => file.episode) files: MediaFile[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
