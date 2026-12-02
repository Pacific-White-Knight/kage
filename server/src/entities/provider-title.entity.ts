import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn, Unique } from 'typeorm';

export type ProviderTitleKind = 'movie' | 'tv';

/**
 * A title imported from a signed-in store. movieId / seriesId point at the library row once TMDB
 * matches it (the same row a folder scan would create). Both stay null when nothing matched.
 */
@Entity('provider_titles')
@Unique('UQ_provider_titles_key', ['connectionId', 'titleKey'])
@Index('IDX_provider_titles_movie', ['movieId'])
@Index('IDX_provider_titles_series', ['seriesId'])
export class ProviderTitle {
  @PrimaryColumn('text') id: string;
  @Column('text') connectionId: string;
  @Column('text') providerId: string;
  @Column('text') titleKey: string;
  @Column('text') kind: ProviderTitleKind;
  @Column('text') title: string;
  @Column('integer', { nullable: true }) year: number | null;
  @Column('integer', { nullable: true }) tmdbId: number | null;
  @Column('text', { nullable: true }) movieId: string | null;
  @Column('text', { nullable: true }) seriesId: string | null;
  @Column('text') watchUrl: string;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
