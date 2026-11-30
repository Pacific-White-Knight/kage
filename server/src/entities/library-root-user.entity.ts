import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { LibraryRoot } from './library-root.entity';
import { User } from './user.entity';

/** A member a restricted library is shared with (admins see every library anyway). */
@Entity('library_root_users')
export class LibraryRootUser {
  @PrimaryColumn('text') libraryRootId: string;
  @PrimaryColumn('text') userId: string;

  @ManyToOne(() => LibraryRoot, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'libraryRootId' })
  libraryRoot: LibraryRoot;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;
}
