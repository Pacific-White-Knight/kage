import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** One signed-in store on this server. The account label is a name, never the store's password. */
@Entity('provider_connections')
export class ProviderConnection {
  @PrimaryColumn('text') id: string;
  @Index({ unique: true })
  @Column('text') providerId: string;
  @Column('text') accountLabel: string;
  @Column('datetime', { default: () => "datetime('now')" }) connectedAt: Date;
  @Column('datetime', { nullable: true }) lastSyncAt: Date | null;
  @Column('text', { nullable: true }) lastError: string | null;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
