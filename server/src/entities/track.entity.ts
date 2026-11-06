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
