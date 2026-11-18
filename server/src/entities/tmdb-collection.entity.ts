import { Column, Entity, PrimaryColumn } from 'typeorm';

/** TMDB's /collection/{id} (a franchise's films, including ones not in the library), cached. */
@Entity('tmdb_collections')
export class TmdbCollection {
  @PrimaryColumn('integer') tmdbId: number;
  @Column('text') name: string;
  /** JSON ICollectionPart[] (library/related.ts). */
  @Column('text') partsJson: string;
  @Column('datetime') fetchedAt: Date;
}
