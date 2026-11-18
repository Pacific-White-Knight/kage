import { randomUUID } from 'crypto';
import { BeforeInsert, BeforeUpdate, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { providerListFields } from '../library/provider-fields';
import { relatedFieldsJson } from '../library/related';
import { MediaFile } from './media-file.entity';

/** Bump when the list-field derivation changes so existing rows are recomputed at startup. */
export const MOVIE_LIST_FIELDS_VERSION = 4;

@Entity('movies')
export class Movie {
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

  // Small copies of fields inside providerJson (~60 KB per movie), so browsing, filtering and
  // sorting the library never has to load or parse the full TMDB payload. Kept in sync by
  // listFieldsSync on every save.
  @Column('text', { nullable: true }) listGenres: string | null;
  @Column('integer', { nullable: true }) listRuntime: number | null;
  @Column('text', { nullable: true }) listRating: string | null;
  @Column('real', { nullable: true }) listScore: number | null;
  /** JSON [{ name, job }] of directors and top cast, for people search. */
  @Column('text', { nullable: true }) listPeople: string | null;
  /** JSON IRelatedFields (library/related.ts): collection, TMDB recommendations and keywords. */
  @Column('text', { nullable: true }) listRelated: string | null;
  @Column('integer', { default: 0 }) listVersion: number;

  @OneToMany(() => MediaFile, (file) => file.movie) files: MediaFile[];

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
    this.listPeople = JSON.stringify(fields.people);
    this.listRelated = relatedFieldsJson(this.providerJson, this.listRelated);
    this.listVersion = MOVIE_LIST_FIELDS_VERSION;
  }
}
