import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { MediaFile } from './media-file.entity';

@Entity('movies')
export class Movie {
  @PrimaryColumn('text') id: string;
  @Column('integer', { nullable: true, unique: true }) tmdbId: number | null;
  @Column('text') title: string;
  @Column('integer', { nullable: true }) year: number | null;
  @Column('text', { nullable: true }) overview: string | null;
  @Column('text', { nullable: true }) posterPath: string | null;
  @Column('text', { nullable: true }) backdropPath: string | null;
  @Column('text', { nullable: true }) providerJson: string | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;

  @OneToMany(() => MediaFile, (file) => file.movie) files: MediaFile[];

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
