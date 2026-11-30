import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Entity, Index, PrimaryColumn } from 'typeorm';

export type MusicDownloadStatus = 'queued' | 'searching' | 'downloading' | 'done' | 'failed';
/** soundtrack: "music - movie soundtracks/<Film> (<Year>)/"; music: "<music>/<Artist>/<Album>/". */
export type MusicDownloadTarget = 'soundtrack' | 'music';

/**
 * One track to fetch from YouTube (music-download.service): matched by artist, title and length,
 * downloaded as audio by the youtube-downloader service, tagged from Deezer and filed in a music
 * library. Tracks requested together (an album) share a groupId.
 */
@Entity('music_downloads')
@Index(['groupId'])
@Index(['status'])
export class MusicDownload {
  @PrimaryColumn('text') id: string;
  /** "dz-album:<id>" (Deezer album) / "yt-playlist:<id>" (YouTube playlist: youtubeId known up front). */
  @Column('text') groupId: string;
  @Column('text') groupTitle: string;
  @Column('text') status: MusicDownloadStatus;
  @Column('text') target: MusicDownloadTarget;
  @Column('integer', { nullable: true }) deezerAlbumId: number | null;
  @Column('integer', { nullable: true }) deezerTrackId: number | null;
  @Column('text') title: string;
  @Column('text') artist: string;
  @Column('text') album: string;
  @Column('text') albumArtist: string;
  @Column('integer', { default: 1 }) trackNumber: number;
  @Column('integer', { default: 1 }) trackCount: number;
  @Column('integer', { default: 1 }) discNumber: number;
  @Column('integer', { default: 1 }) discCount: number;
  @Column('integer', { nullable: true }) year: number | null;
  /** Seconds (Deezer), to pick the YouTube upload of the same length. */
  @Column('integer', { default: 0 }) duration: number;
  @Column('text', { nullable: true }) coverUrl: string | null;
  /** Where the file goes (decided when the album is queued, so all its tracks land together). */
  @Column('text') folder: string;
  @Column('text') fileName: string;
  @Column('text', { nullable: true }) youtubeId: string | null;
  @Column('text', { nullable: true }) youtubeTitle: string | null;
  @Column('text', { nullable: true }) filePath: string | null;
  @Column('text', { nullable: true }) error: string | null;
  @Column('integer', { default: 0 }) attempts: number;
  @Column('datetime', { default: () => "datetime('now')" }) createdAt: Date;
  @Column('datetime', { default: () => "datetime('now')" }) updatedAt: Date;

  @BeforeInsert()
  assignId() {
    if (!this.id) this.id = randomUUID();
  }
}
