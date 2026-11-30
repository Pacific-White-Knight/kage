import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * What the household decided about a movie's online soundtrack suggestion (by TMDB id, so it
 * holds for the library page and the TMDB page alike): the album picked instead of the automatic
 * one, "It's correct" on a doubtful match, or the suggestion hidden for this title.
 */
@Entity('soundtrack_choices')
export class SoundtrackChoice {
  @PrimaryColumn('integer') tmdbId: number;
  /** Candidate id ("dz:<deezer id>" / "wd:<n>"); null = the automatic pick. */
  @Column('text', { nullable: true }) choiceId: string | null;
  /** The shown album was confirmed by a person, so no mismatch warning. */
  @Column('boolean', { default: false }) confirmed: boolean;
  @Column('boolean', { default: false }) hidden: boolean;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;
}
