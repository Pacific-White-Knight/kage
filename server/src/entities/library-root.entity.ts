import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, PrimaryColumn } from 'typeorm';
import { LibraryKind } from '../common/enums';

@Entity('library_roots')
export class LibraryRoot {
  @PrimaryColumn('text') id: string;
  @Column('text') path: string;
  @Column('text') kind: LibraryKind;
  /** Audio libraries: look up book covers on Open Library for collections without one. */
  @Column('boolean', { default: false }) lookupCovers: boolean;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
