import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm';
import { ItemKind } from '../common/enums';
import { User } from './user.entity';

@Entity('playback_states')
@Unique(['userId', 'itemKind', 'itemId'])
export class PlaybackState {
  @PrimaryColumn('text') id: string;
  @Column('text') userId: string;
  @Column('text') itemKind: ItemKind;
  @Column('text') itemId: string;
  @Column('real', { default: 0 }) positionSeconds: number;
  @Column('real', { default: 0 }) durationSeconds: number;
  @Column('boolean', { default: false }) watched: boolean;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;

  @ManyToOne(() => User, (user) => user.playbackStates, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
