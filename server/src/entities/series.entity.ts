import { randomUUID } from 'crypto';
import { BeforeInsert, BeforeUpdate, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { airingFieldsJson } from '../library/airing';
import { providerListFields } from '../library/provider-fields';
import { relatedFieldsJson } from '../library/related';
import { Season } from './season.entity';
import { Episode } from './episode.entity';

/** Bump when the list-field derivation changes so existing rows are recomputed at startup. */
export const SERIES_LIST_FIELDS_VERSION = 4;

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
  /** Last TMDB refresh (Refresh button or the weekly Refresh metadata task); null = only the first match. */
  @Column('datetime', { nullable: true }) metadataRefreshedAt: Date | null;

  // Small copies of fields inside providerJson (~270 KB per show: every season's credits), so the
  // TV grid, Home and "similar shows" never load or parse the full TMDB payload. Kept in sync by
  // listFieldsSync on every save (same scheme as movies).
  @Column('text', { nullable: true }) listGenres: string | null;
  @Column('integer', { nullable: true }) listRuntime: number | null;
  @Column('text', { nullable: true }) listRating: string | null;
  @Column('real', { nullable: true }) listScore: number | null;
  /** JSON IRelatedFields (library/related.ts): TMDB recommendations and keywords. */
  @Column('text', { nullable: true }) listRelated: string | null;
  /**
   * JSON { next, last } of the show's next and last aired episode (air date, season, episode,
   * title). Home's "New episodes you're missing" reads this instead of providerJson.
   */
  @Column('text', { nullable: true }) listAiring: string | null;
  @Column('integer', { default: 0 }) listVersion: number;

  @OneToMany(() => Season, (season) => season.series) seasons: Season[];
  @OneToMany(() => Episode, (episode) => episode.series) episodes: Episode[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }

  @BeforeInsert()
  @BeforeUpdate()
  listFieldsSync() {
    if (this.providerJson === undefined) return;
    const fields = providerListFields(this.providerJson);
    this.listGenres = JSON.stringify(fields.genres);
    this.listRuntime = fields.runtime;
    this.listRating = fields.rating;
    this.listScore = fields.score;
    this.listRelated = relatedFieldsJson(this.providerJson, this.listRelated);
    this.listAiring = airingFieldsJson(this.providerJson);
    this.listVersion = SERIES_LIST_FIELDS_VERSION;
  }
}
