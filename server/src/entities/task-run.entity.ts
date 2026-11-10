import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * running: in progress (or the server stopped mid-run; marked interrupted on the next start).
 * finished: went through its files. stopped: the maintenance window ended first.
 * cancelled: stopped from Settings. failed: an error ended the run.
 */
export type TaskRunStatus = 'running' | 'finished' | 'stopped' | 'cancelled' | 'failed' | 'interrupted';
export type TaskRunTrigger = 'scheduled' | 'manual';

/** One run of a scheduled task (Settings → Scheduled tasks shows the latest ones as ticks). */
@Entity('task_runs')
@Index(['taskId', 'startedAt'])
export class TaskRun {
  @PrimaryGeneratedColumn() id: number;
  @Column('text') taskId: string;
  @Column('text') trigger: TaskRunTrigger;
  @Column('text') status: TaskRunStatus;
  @Column('datetime') startedAt: Date;
  @Column('datetime', { nullable: true }) endedAt: Date | null;
  /** Files this run set out to process (0 for tasks without files). */
  @Column('integer', { default: 0 }) total: number;
  @Column('integer', { default: 0 }) processed: number;
  @Column('integer', { default: 0 }) failed: number;
  /** Summary, or the error that ended the run. */
  @Column('text', { nullable: true }) message: string | null;
}
