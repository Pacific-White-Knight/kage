import { Column, Entity, PrimaryColumn } from 'typeorm';

export type SegmentAnalysisStatus = 'found' | 'none';

@Entity('segment_analyses')
export class SegmentAnalysis {
  @PrimaryColumn('text') fileId: string;
  @Column('integer') mtime: number;
  @Column('integer') size: number;
  @Column('datetime', { default: () => "datetime('now')" }) analyzedAt: Date;
  @Column('text', { nullable: true }) introStatus: SegmentAnalysisStatus | null;
  @Column('text', { nullable: true }) creditsStatus: SegmentAnalysisStatus | null;
}
