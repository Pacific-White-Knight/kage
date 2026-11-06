import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, PrimaryColumn } from 'typeorm';
import { TranscodeKind } from '../common/enums';

@Entity('transcode_sessions')
export class TranscodeSession {
  @PrimaryColumn('text') id: string;
  @Column('text') userId: string;
  @Column('text') fileId: string;
  @Column('text') kind: TranscodeKind;
  @Column('integer', { nullable: true }) ffmpegPid: number | null;
  @Column('text') outputPath: string;
  @Column('integer', { nullable: true }) bitrate: number | null;
  @Column('real', { default: 0 }) startSeconds: number;
  @Column('datetime', { default: () => "datetime('now')" }) lastAccessAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
