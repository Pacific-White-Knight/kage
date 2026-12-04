import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { UserRole } from '../common/enums';
import { Session } from './session.entity';
import { PlaybackState } from './playback-state.entity';

@Entity('users')
export class User {
  @PrimaryColumn('text') id: string;
  @Column('text', { unique: true }) username: string;
  @Column('text') passwordHash: string;
  @Column('text', { default: UserRole.MEMBER }) role: UserRole;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
  /** Release notes this user has been shown (ids; server/src/updates/release-notes.service.ts). Null: never asked. */
  @Column('simple-json', { nullable: true }) releaseNotesSeen: string[] | null;

  @OneToMany(() => Session, (session) => session.user) sessions: Session[];
  @OneToMany(() => PlaybackState, (state) => state.user) playbackStates: PlaybackState[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
