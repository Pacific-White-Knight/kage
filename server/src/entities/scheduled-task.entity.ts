import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('scheduled_tasks')
export class ScheduledTask {
  @PrimaryColumn('text') id: string;
  @Column('boolean', { default: true }) enabled: boolean;
  @Column('text', { default: 'nightly' }) cadence: string;
  @Column('datetime', { nullable: true }) lastRunAt: Date | null;
  @Column('integer', { nullable: true }) lastDurationMs: number | null;
  @Column('text', { nullable: true }) lastMessage: string | null;
  @Column('text', { nullable: true }) cursor: string | null;
}
