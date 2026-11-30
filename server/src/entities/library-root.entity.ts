import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, PrimaryColumn } from 'typeorm';
import { LibraryKind } from '../common/enums';

export type LibraryAccess = 'all' | 'restricted';

@Entity('library_roots')
export class LibraryRoot {
  @PrimaryColumn('text') id: string;
  @Column('text') path: string;
  @Column('text') kind: LibraryKind;
  /** Audio libraries: look up book covers on Open Library for collections without one. */
  @Column('boolean', { default: false }) lookupCovers: boolean;
  /**
   * Who sees the library's content: everyone, or (restricted) admins plus the members listed in
   * library_root_users. See access/library-access.ts.
   */
  @Column('text', { default: 'all' }) access: LibraryAccess;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
