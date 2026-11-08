import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';
import { Artist } from './artist.entity';
import { Album } from './album.entity';
import { MediaFile } from './media-file.entity';

@Entity('tracks')
export class Track {
  @PrimaryColumn('text') id: string;
  @Column('text') artistId: string;
  @Column('text') albumId: string;
  @Column('text') title: string;
  @Column('integer', { nullable: true }) trackNumber: number | null;
  @Column('integer', { nullable: true }) discNumber: number | null;
  @Column('real', { nullable: true }) duration: number | null;
  @Column('text', { nullable: true }) musicbrainzId: string | null;
  /** First genre tag; '' once read and empty (so the backfill doesn't retry), null = not read yet. */
  @Column('text', { nullable: true }) genre: string | null;
  /**
   * The track's own embedded picture (images/tracks/…) when it differs from the album cover;
   * '' = none (use the album's), null = not read yet (the music backfill fills it).
   */
  @Column('text', { nullable: true }) coverPath: string | null;
  /** Tint of coverPath (#rrggbb), like Album.coverColor. */
  @Column('text', { nullable: true }) coverColor: string | null;
  /** Integrated loudness (LUFS) and true peak (dBTP), for loudness leveling in the app. */
  @Column('real', { nullable: true }) loudness: number | null;
  @Column('real', { nullable: true }) truePeak: number | null;
  /** 'tags' (ReplayGain) | 'ebur128' (measured) | '' (couldn't measure); null = not done yet. */
  @Column('text', { nullable: true }) loudnessSource: string | null;

  @ManyToOne(() => Artist, (artist) => artist.tracks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'artistId' })
  artist: Artist;

  @ManyToOne(() => Album, (album) => album.tracks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'albumId' })
  album: Album;

  @OneToMany(() => MediaFile, (file) => file.track) files: MediaFile[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
