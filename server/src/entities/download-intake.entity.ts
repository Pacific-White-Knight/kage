import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn } from 'typeorm';

export type DownloadIntakeStatus = 'pending' | 'review' | 'moving' | 'copied' | 'unmatched' | 'skipped' | 'failed';
export type DownloadIntakeKind = 'movie' | 'episode' | 'music' | 'other';

@Entity('download_intake')
export class DownloadIntake {
  @PrimaryColumn('text') id: string;
  @Index({ unique: true })
  @Column('text') sourcePath: string;
  @Column('text', { nullable: true }) destPath: string | null;
  @Column('text', { nullable: true }) proposedPath: string | null;
  @Column('text', { default: 'pending' }) status: DownloadIntakeStatus;
  @Column('text', { nullable: true }) kind: DownloadIntakeKind | null;
  @Column('text', { nullable: true }) title: string | null;
  @Column('integer', { nullable: true }) tmdbId: number | null;
  @Column('integer', { nullable: true }) seasonNumber: number | null;
  @Column('integer', { nullable: true }) episodeNumber: number | null;
  @Column('text', { nullable: true }) episodeTitle: string | null;
  @Column('text', { nullable: true }) groupKey: string | null;
  @Column('text', { nullable: true }) error: string | null;
  @Column('real', { default: 0 }) filePercent: number;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
