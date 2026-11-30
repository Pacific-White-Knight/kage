import { Column, Entity, PrimaryColumn } from 'typeorm';

export type SegmentAnalysisStatus = 'found' | 'none';

/** Bump when detection logic changes so previously analyzed files are re-run. */
export const SEGMENT_ANALYSIS_VERSION = 4;

/**
 * Bump when only the credits decision changes: credits are decided again (from the cached
 * fingerprints) without redoing intros and openings. 1: short audio credits checked against a
 * dark credits roll (tasks/credits-extend.ts).
 */
export const CREDITS_ANALYSIS_VERSION = 1;

@Entity('segment_analyses')
export class SegmentAnalysis {
  @PrimaryColumn('text') fileId: string;
  @Column('integer') mtime: number;
  @Column('integer') size: number;
  @Column('integer', { default: 0 }) version: number;
  @Column('datetime', { default: () => "datetime('now')" }) analyzedAt: Date;
  @Column('text', { nullable: true }) introStatus: SegmentAnalysisStatus | null;
  @Column('text', { nullable: true }) creditsStatus: SegmentAnalysisStatus | null;
  /** CREDITS_ANALYSIS_VERSION the credits were decided with (0: before it existed). */
  @Column('integer', { default: 0 }) creditsVersion: number;
  /** Recap / preview before the intro (decided with the intro); null = not checked yet. */
  @Column('text', { nullable: true }) openingStatus: SegmentAnalysisStatus | null;
  /** Runs in a row that could not read the file (ffmpeg errors); detection gives up at a few. */
  @Column('integer', { default: 0 }) failures: number;
}
