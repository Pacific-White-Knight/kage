import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { DownloadPart } from './download-part.entity';

export type DownloadPackageStatus =
  | 'checking'
  | 'incomplete'
  | 'collected'
  | 'queued'
  | 'downloading'
  | 'extract_waiting'
  | 'extracting'
  | 'extracted'
  | 'needs_password'
  | 'failed';

@Entity('download_packages')
export class DownloadPackage {
  @PrimaryColumn('text') id: string;
  @Column('text') source: 'paste' | 'clipboard';
  @Column('text') status: DownloadPackageStatus;
  @Column('text', { nullable: true }) destDir: string | null;
  @Column('text', { nullable: true }) error: string | null;
  @Column('real', { default: 0 }) extractPercent: number;
  @Column('text', { nullable: true }) archivePassword: string | null;
  @Column('text') urlKey: string;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;

  @OneToMany(() => DownloadPart, (part) => part.package, { cascade: true })
  parts: DownloadPart[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
