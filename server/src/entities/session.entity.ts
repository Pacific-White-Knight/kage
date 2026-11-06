import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { User } from './user.entity';

@Entity('sessions')
export class Session {
  @PrimaryColumn('text') id: string;
  @Column('text', { unique: true }) token: string;
  @Column('text') userId: string;
  @Column('datetime') expiresAt: Date;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @ManyToOne(() => User, (user) => user.sessions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
