import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('scheduler_settings')
export class SchedulerSettings {
  @PrimaryColumn('text') id: string;
  @Column('integer', { default: 2 }) windowStart: number;
  @Column('integer', { default: 5 }) windowEnd: number;
  @Column('boolean', { default: true }) pauseOnStream: boolean;
  @Column('text', { nullable: true }) resumeSeasonId: string | null;
  @Column('boolean', { default: false }) chromaprint: boolean;
  @Column('boolean', { default: false }) blackframe: boolean;
}
