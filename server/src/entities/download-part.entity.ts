import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { DownloadPackage } from './download-package.entity';

export type DownloadPartAvailability = 'checking' | 'online' | 'offline' | 'unsupported' | 'unchecked';
export type DownloadPartStatus = 'queued' | 'downloading' | 'done' | 'failed';

@Entity('download_parts')
export class DownloadPart {
  @PrimaryColumn('text') id: string;
  @Index()
  @Column('text') packageId: string;
  @Column('text') url: string;
  @Column('text', { nullable: true }) hostId: string | null;
  @Column('text', { nullable: true }) hostFileId: string | null;
  @Column('text', { nullable: true }) fileName: string | null;
  @Column('integer', { nullable: true }) size: number | null;
  @Column('text', { default: 'checking' }) availability: DownloadPartAvailability;
  @Column('text', { nullable: true }) availabilityError: string | null;
  @Column('integer', { default: 0 }) bytesDone: number;
  @Column('integer', { default: 0 }) bytesTotal: number;
  @Column('text', { default: 'queued' }) status: DownloadPartStatus;
  @Column('text', { nullable: true }) path: string | null;

  @ManyToOne(() => DownloadPackage, (pkg) => pkg.parts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'packageId' })
  package: DownloadPackage;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
