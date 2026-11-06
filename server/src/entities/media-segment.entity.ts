import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn, Unique } from 'typeorm';

export type SegmentKind = 'intro' | 'credits';
export type SegmentSource = 'chapter' | 'chromaprint' | 'blackframe';

@Entity('media_segments')
@Unique(['fileId', 'kind'])
export class MediaSegment {
  @PrimaryColumn('text') id: string;
  @Index()
  @Column('text') fileId: string;
  @Column('text', { nullable: true }) episodeId: string | null;
  @Column('text') kind: SegmentKind;
  @Column('real') startSeconds: number;
  @Column('real') endSeconds: number;
  @Column('text') source: SegmentSource;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
