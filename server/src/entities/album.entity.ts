import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';
import { Artist } from './artist.entity';
import { Track } from './track.entity';

@Entity('albums')
export class Album {
  @PrimaryColumn('text') id: string;
  @Column('text') artistId: string;
  @Column('text') title: string;
  @Column('integer', { nullable: true }) year: number | null;
  @Column('text', { nullable: true }) musicbrainzId: string | null;
  @Column('text', { nullable: true }) coverPath: string | null;
  @Column('text', { nullable: true }) providerJson: string | null;
  @Column('text', { nullable: true }) coverLookupError: string | null;
  /** Dominant cover colour (#rrggbb) for tinting the app's Now Playing; '' when there's no cover. */
  @Column('text', { nullable: true }) coverColor: string | null;
  /** Detected type: album / single / compilation / soundtrack (music/album-kind.ts); null until computed. */
  @Column('text', { nullable: true }) kind: string | null;
  /** Type set by hand in Edit metadata; wins over the detected one. */
  @Column('text', { nullable: true }) kindOverride: string | null;
  /** The matched MusicBrainz release group is a soundtrack; null when not looked up. */
  @Column('boolean', { nullable: true }) mbSoundtrack: boolean | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @ManyToOne(() => Artist, (artist) => artist.albums, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'artistId' })
  artist: Artist;

  @OneToMany(() => Track, (track) => track.album) tracks: Track[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
