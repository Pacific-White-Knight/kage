import { Column, Entity, PrimaryColumn } from 'typeorm';

export type SegmentAnalysisStatus = 'found' | 'none';

/** Bump when detection logic changes so previously analyzed files are re-run. */
export const SEGMENT_ANALYSIS_VERSION = 4;

@Entity('segment_analyses')
export class SegmentAnalysis {
  @PrimaryColumn('text') fileId: string;
  @Column('integer') mtime: number;
  @Column('integer') size: number;
  @Column('integer', { default: 0 }) version: number;
  @Column('datetime', { default: () => "datetime('now')" }) analyzedAt: Date;
  @Column('text', { nullable: true }) introStatus: SegmentAnalysisStatus | null;
  @Column('text', { nullable: true }) creditsStatus: SegmentAnalysisStatus | null;
  /** Recap / preview before the intro (decided with the intro); null = not checked yet. */
  @Column('text', { nullable: true }) openingStatus: SegmentAnalysisStatus | null;
  /** Runs in a row that could not read the file (ffmpeg errors); detection gives up at a few. */
  @Column('integer', { default: 0 }) failures: number;
}
