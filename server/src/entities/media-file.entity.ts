import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { HdrKind } from '../common/enums';
import { LibraryRoot } from './library-root.entity';
import { Movie } from './movie.entity';
import { Episode } from './episode.entity';
import { Track } from './track.entity';
import { AudioPart } from './audio-part.entity';

@Entity('media_files')
// Covers the movie-browse size lookup without reading each row's large ffprobeJson.
@Index('IDX_media_files_movie_size', ['movieId', 'width', 'height'])
// Episode / track -> files joins (show page, Continue Watching, album pages, music sync). Without
// these, SQLite builds a temporary index over every file row (~43 MB of ffprobeJson) per query.
@Index('IDX_media_files_episode', ['episodeId'])
@Index('IDX_media_files_track', ['trackId'])
@Index('IDX_media_files_audio_part', ['audioPartId'])
// Per-user library access (access/library-access.ts): each query reads these narrow indexes
// instead of whole rows (which carry the ffprobe JSON): ~400 ms → ~50 ms on a 20k-file library.
@Index('IDX_media_files_access', ['libraryRootId', 'movieId', 'episodeId', 'trackId', 'id'])
@Index('IDX_media_files_episode_root', ['episodeId', 'libraryRootId'])
export class MediaFile {
  @PrimaryColumn('text') id: string;
  @Index({ unique: true })
  @Column('text') path: string;
  @Column('text') libraryRootId: string;
  @Column('integer') size: number;
  @Column('integer') mtime: number;
  @Column('real', { nullable: true }) duration: number | null;
  @Column('text', { nullable: true }) videoCodec: string | null;
  @Column('text', { nullable: true }) audioCodecs: string | null;
  @Column('integer', { nullable: true }) width: number | null;
  @Column('integer', { nullable: true }) height: number | null;
  @Column('text', { default: HdrKind.NONE }) hdrKind: HdrKind;
  @Column('text', { nullable: true }) ffprobeJson: string | null;
  @Column('text', { nullable: true }) movieId: string | null;
  @Column('text', { nullable: true }) episodeId: string | null;
  @Column('text', { nullable: true }) trackId: string | null;
  @Column('text', { nullable: true }) audioPartId: string | null;
  @Column('text', { nullable: true }) damageKind: string | null;
  @Column('text', { nullable: true }) damageError: string | null;
  @Column('datetime', { nullable: true }) damagedAt: Date | null;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;

  @ManyToOne(() => LibraryRoot, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'libraryRootId' })
  libraryRoot: LibraryRoot;

  @ManyToOne(() => Movie, (movie) => movie.files, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'movieId' })
  movie: Movie | null;

  @ManyToOne(() => Episode, (episode) => episode.files, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'episodeId' })
  episode: Episode | null;

  @ManyToOne(() => Track, (track) => track.files, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'trackId' })
  track: Track | null;

  @ManyToOne(() => AudioPart, (part) => part.files, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'audioPartId' })
  audioPart: AudioPart | null;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
