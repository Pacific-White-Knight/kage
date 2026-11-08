import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryColumn, Unique } from 'typeorm';
import { Series } from './series.entity';
import { Episode } from './episode.entity';

@Entity('seasons')
@Unique(['seriesId', 'seasonNumber'])
export class Season {
  @PrimaryColumn('text') id: string;
  @Column('text') seriesId: string;
  @Column('integer') seasonNumber: number;
  @Column('integer', { nullable: true }) tmdbId: number | null;
  @Column('text', { nullable: true }) title: string | null;
  @Column('text', { nullable: true }) posterPath: string | null;
  /** Last time TMDB was asked for a season poster and had none (rechecked after a while). */
  @Column('datetime', { nullable: true }) posterCheckedAt: Date | null;

  @ManyToOne(() => Series, (series) => series.seasons, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'seriesId' })
  series: Series;

  @OneToMany(() => Episode, (episode) => episode.season) episodes: Episode[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
