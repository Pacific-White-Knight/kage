import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';
import { AudioPart } from './audio-part.entity';
import { LibraryRoot } from './library-root.entity';

/**
 * A folder of spoken audio in an Audio library (an audiobook, a radio show or serial, a comedy
 * album): every folder that directly holds audio files is one, its files are the parts.
 */
@Entity('audio_collections')
export class AudioCollection {
  @PrimaryColumn('text') id: string;
  @Column('text') libraryRootId: string;
  /** The folder's full path. */
  @Index({ unique: true })
  @Column('text') folder: string;
  @Column('text') title: string;
  /** From an "Author - Title" folder name. */
  @Column('text', { nullable: true }) author: string | null;
  @Column('integer', { nullable: true }) year: number | null;
  /** The folders between the library and this one ("George Carlin - Discography"), or null. */
  @Column('text', { nullable: true }) groupTitle: string | null;
  /** images/audio/<id>/cover.jpg */
  @Column('text', { nullable: true }) coverPath: string | null;
  @Column('text', { nullable: true }) coverColor: string | null;
  /** folder | embedded | openlibrary | upload */
  @Column('text', { nullable: true }) coverSource: string | null;
  /** Last Open Library lookup that found nothing (asked again after a while). */
  @Column('datetime', { nullable: true }) coverLookupAt: Date | null;
  @Column('integer', { default: 0 }) partCount: number;
  @Column('real', { default: 0 }) duration: number;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @ManyToOne(() => LibraryRoot, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'libraryRootId' })
  libraryRoot: LibraryRoot;

  @OneToMany(() => AudioPart, (part) => part.collection) parts: AudioPart[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
