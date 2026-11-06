import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { Album } from './album.entity';
import { Track } from './track.entity';

@Entity('artists')
export class Artist {
  @PrimaryColumn('text') id: string;
  @Column('text') name: string;
  @Column('text', { nullable: true }) musicbrainzId: string | null;

  @OneToMany(() => Album, (album) => album.artist) albums: Album[];
  @OneToMany(() => Track, (track) => track.artist) tracks: Track[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
