import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';
import { AudioCollection } from './audio-collection.entity';
import { MediaFile } from './media-file.entity';

/** One file of an audio collection: a chapter, an episode, a part of a serial. */
@Entity('audio_parts')
@Index('IDX_audio_parts_collection', ['collectionId', 'sortIndex'])
export class AudioPart {
  @PrimaryColumn('text') id: string;
  @Column('text') collectionId: string;
  @Column('text') title: string;
  /** Position in the collection (0-based), from audio-names partsOrder. */
  @Column('integer', { default: 0 }) sortIndex: number;
  /** YYYY-MM-DD broadcast date from the file name. */
  @Column('text', { nullable: true }) airDate: string | null;
  @Column('integer', { nullable: true }) episodeNumber: number | null;
  @Column('real', { nullable: true }) duration: number | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @ManyToOne(() => AudioCollection, (collection) => collection.parts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'collectionId' })
  collection: AudioCollection;

  @OneToMany(() => MediaFile, (file) => file.audioPart) files: MediaFile[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
