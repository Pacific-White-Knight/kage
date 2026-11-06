import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { Season } from './season.entity';
import { Episode } from './episode.entity';

@Entity('series')
export class Series {
  @PrimaryColumn('text') id: string;
  @Column('integer', { nullable: true, unique: true }) tmdbId: number | null;
  @Column('text') title: string;
  @Column('integer', { nullable: true }) year: number | null;
  @Column('text', { nullable: true }) overview: string | null;
  @Column('text', { nullable: true }) posterPath: string | null;
  @Column('text', { nullable: true }) backdropPath: string | null;
  @Column('text', { nullable: true }) providerJson: string | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @OneToMany(() => Season, (season) => season.series) seasons: Season[];
  @OneToMany(() => Episode, (episode) => episode.series) episodes: Episode[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
