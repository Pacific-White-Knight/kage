import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn, Unique } from 'typeorm';

/** What the detection tasks are asked for ("Detect intros" also finds recaps and previews). */
export type SegmentKind = 'intro' | 'credits';
/** What a stored segment is: a recap / preview is the montage before the intro (tasks/frame-match). */
export type StoredSegmentKind = SegmentKind | 'recap' | 'preview';
export type SegmentSource = 'chapter' | 'chromaprint' | 'blackframe' | 'frames';

@Entity('media_segments')
@Unique(['fileId', 'kind'])
export class MediaSegment {
  @PrimaryColumn('text') id: string;
  @Index()
  @Column('text') fileId: string;
  @Column('text', { nullable: true }) episodeId: string | null;
  @Column('text') kind: StoredSegmentKind;
  @Column('real') startSeconds: number;
  @Column('real') endSeconds: number;
  @Column('text') source: SegmentSource;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
