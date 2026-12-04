import {
  Controller, Get, NotFoundException, Param, Query, Req, Res, UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { spawn } from 'child_process';
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { MoreThan, Repository } from 'typeorm';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { IAuthUser } from '../auth/auth.types';
import { Episode, LiveTvRecording, MediaFile, MediaSegment, Movie, Season, Series, Track } from '../entities';
import { FfmpegService, IAudioTrack } from '../ffmpeg/ffmpeg.service';
import { AccessService, IAccessScope, accessSees } from '../access/access.service';
import { LibraryService } from '../library/library.service';
import { TranscodeService } from './transcode.service';

const DIRECT_AUDIO_EXT = new Set(['.mp3', '.aac', '.ogg', '.opus', '.wav', '.flac', '.m4a']);
/** AAC / ALAC containers: players without those codecs (stock QtWebEngine) get MP3 instead. */
const AAC_AUDIO_EXT = new Set(['.aac', '.m4a']);

@Controller('api')
@UseGuards(AuthGuard)
export class PlaybackController {
  constructor(
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(Track) private readonly tracks: Repository<Track>,
    @InjectRepository(MediaSegment) private readonly segments: Repository<MediaSegment>,
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    @InjectRepository(LiveTvRecording) private readonly recordings: Repository<LiveTvRecording>,
    private readonly transcode: TranscodeService,
    private readonly ffmpeg: FfmpegService,
    private readonly library: LibraryService,
    private readonly access: AccessService,
  ) {}

  @Get('playback/:fileId')
  async playback(
    @Param('fileId') fileId: string,
    @CurrentUser() user: IAuthUser,
    @Query('profile') profile: 'browser' | 'remote' | 'native' | 'mobile' = 'browser',
    @Query('start') start = '0',
    @Query('hevc') hevc = '0',
    @Query('quality') qualityRaw = 'original',
    @Query('audio') audioRaw = '0',
    @Query('codecs') codecsRaw = '',
    @Query('hdr') hdrRaw = '',
    @Query('max') maxRaw = '',
  ) {
    const file = await this.files.findOne({ where: { id: fileId } });
    if (!file) throw new NotFoundException('File not found');
    await this.access.fileAssert(user, file.id);
    const startSeconds = Number(start) || 0;
    if (profile === 'mobile') {
      return this.mobilePlayback(file, user, startSeconds, qualityRaw, audioRaw, codecsRaw, hdrRaw, maxRaw);
    }
    if (profile === 'native') {
      // Native players (the Qt app's mpv) play anything: always direct, never HLS. They open the
      // local `file.path` when it exists on their machine, else the stream URL, and seek and pick
      // audio/subtitle tracks themselves.
      return {
        mode: 'direct',
        url: `/api/stream/${file.id}`,
        duration: file.duration,
        startSeconds,
        file: this.library.filePublic(file, true),
        ...await this.playbackExtras(file, user),
        qualities: [],
        quality: 'original',
        audioTracks: await this.audioTracksFor(file),
        audioIndex: 0,
      };
    }
    const canHevc = hevc === '1' || hevc === 'true';
    const quality = this.transcode.qualityParse(qualityRaw);
    const canDirect = this.transcode.canDirectPlay(file, profile, canHevc);
    const audioTracks = await this.audioTracksFor(file);
    const audioIndex = Math.min(
      Math.max(0, Number(audioRaw) || 0),
      Math.max(0, audioTracks.length - 1),
    );
    const extras = {
      ...await this.playbackExtras(file, user),
      qualities: this.transcode.qualityOptions(file, canDirect),
      quality: quality.id,
      audioTracks,
      audioIndex,
    };
    if (quality.id === 'original' && canDirect && startSeconds < 1 && audioIndex === 0) {
      return {
        mode: 'direct',
        url: `/api/stream/${file.id}`,
        duration: file.duration,
        startSeconds: 0,
        file: this.library.filePublic(file, true),
        ...extras,
      };
    }
    const session = await this.transcode.hlsStart({
      userId: user.id,
      file,
      startSeconds,
      maxHeight: quality.height ?? undefined,
      canHevc,
      forceEncode: Boolean(quality.height),
      videoBitrateKbps: quality.bitrateKbps,
      audioIndex,
    });
    return {
      mode: 'hls',
      url: `/api/hls/${session.id}/index.m3u8`,
      sessionId: session.id,
      duration: file.duration,
      startSeconds: session.startSeconds,
      file: this.library.filePublic(file, true),
      ...extras,
    };
  }

  /**
   * The mobile app (Media3): it plays the original whenever the device decodes the video (`codecs`,
   * `hdr`: what it reported), seeking and switching audio itself; otherwise, or for a lower
   * quality, the server converts to H.264 HLS from `start`, with audio track `audio`.
   * `max` ('1080' | '720'): the device's streaming ceiling (kage-mobile Settings). It applies only
   * to a plain Original request, and only converts a file taller than it; smaller files still play
   * directly. A quality picked in the player is sent without `max`.
   */
  private async mobilePlayback(
    file: MediaFile,
    user: IAuthUser,
    startSeconds: number,
    qualityRaw: string,
    audioRaw: string,
    codecsRaw: string,
    hdrRaw: string,
    maxRaw = '',
  ) {
    const caps = this.transcode.deviceCapsParse(codecsRaw, hdrRaw);
    const canDirect = this.transcode.deviceCanDecode(file, caps);
    let quality = this.transcode.qualityParse(qualityRaw);
    const ceiling = maxRaw ? this.transcode.qualityParse(maxRaw) : null;
    if (quality.id === 'original' && ceiling?.height && (file.height || 0) > ceiling.height + 16) quality = ceiling;
    const audioTracks = await this.audioTracksFor(file);
    const audioIndex = Math.min(Math.max(0, Number(audioRaw) || 0), Math.max(0, audioTracks.length - 1));
    const qualities = this.transcode.qualityOptions(file, canDirect, 'converted by server');
    // Right after Original: convert at full size when direct play misbehaves on this device.
    if (canDirect) qualities.splice(1, 0, this.transcode.convertOption(file));
    const extras = {
      ...await this.playbackExtras(file, user),
      canDirect,
      qualities,
      quality: quality.id,
      audioTracks,
      audioIndex,
    };
    if (quality.id === 'original' && canDirect) {
      return {
        mode: 'direct',
        url: `/api/stream/${file.id}`,
        duration: file.duration,
        startSeconds,
        file: this.library.filePublic(file, true),
        ...extras,
      };
    }
    const session = await this.transcode.hlsStart({
      userId: user.id,
      file,
      startSeconds,
      maxHeight: quality.height ?? undefined,
      // The device can't decode the original (or was asked to convert): always a new H.264 picture, never a copy.
      forceEncode: Boolean(quality.height) || !canDirect || quality.id === 'convert',
      videoBitrateKbps: quality.bitrateKbps,
      audioIndex,
    });
    return {
      mode: 'hls',
      url: `/api/hls/${session.id}/index.m3u8`,
      sessionId: session.id,
      duration: file.duration,
      startSeconds: session.startSeconds,
      file: this.library.filePublic(file, true),
      ...extras,
    };
  }

  private async playbackExtras(file: MediaFile, user: IAuthUser) {
    const rows = await this.segments.find({ where: { fileId: file.id } });
    const segments = rows.map((row) => ({
      kind: row.kind,
      startSeconds: row.startSeconds,
      endSeconds: row.endSeconds,
    }));
    const emptyNext = { nextFileId: null as string | null, nextTitle: null as string | null };
    const recording = !file.movieId && !file.episodeId ? await this.recordings.findOneBy({ fileId: file.id }) : null;
    if (recording) {
      // A Live TV recording: its guide details, and the player saves progress as a recording.
      const when = new Date(recording.start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      return {
        segments,
        title: recording.title,
        subtitle: [recording.subtitle, `Recorded ${when}`, recording.channelName].filter(Boolean).join(' · '),
        seriesId: null as string | null,
        seasonNumber: null as number | null,
        episodeNumber: null as number | null,
        recording: true,
        ...emptyNext,
      };
    }
    if (file.movieId) {
      const movie = await this.movies.findOne({ where: { id: file.movieId } });
      return {
        segments,
        title: movie?.title || null,
        subtitle: movie?.year ? String(movie.year) : null,
        seriesId: null as string | null,
        seasonNumber: null as number | null,
        episodeNumber: null as number | null,
        ...emptyNext,
      };
    }
    if (!file.episodeId) {
      return {
        segments,
        title: null as string | null,
        subtitle: null as string | null,
        seriesId: null as string | null,
        seasonNumber: null as number | null,
        episodeNumber: null as number | null,
        ...emptyNext,
      };
    }
    const episode = await this.episodes.findOne({ where: { id: file.episodeId } });
    const season = episode ? await this.seasons.findOne({ where: { id: episode.seasonId } }) : null;
    const show = episode ? await this.series.findOne({ where: { id: episode.seriesId } }) : null;
    const next = await this.nextEpisodeFile(file.episodeId, await this.access.scope(user));
    const seasonNumber = season?.seasonNumber ?? null;
    const episodeNumber = episode?.episodeNumber ?? null;
    const episodeTitle = episode?.title || null;
    const subtitle = seasonNumber != null && episodeNumber != null
      ? `S${seasonNumber} · E${episodeNumber}${episodeTitle ? ` — ${episodeTitle}` : ''}`
      : episodeTitle;
    return {
      segments,
      title: show?.title || null,
      subtitle,
      seriesId: episode?.seriesId ?? null,
      seasonNumber,
      episodeNumber,
      nextFileId: next?.fileId ?? null,
      nextTitle: next?.title ?? null,
    };
  }

  /** The next episode this user can play (a show split across libraries skips the hidden ones). */
  private async nextEpisodeFile(episodeId: string, scope: IAccessScope): Promise<{ fileId: string; title: string } | null> {
    const episode = await this.episodes.findOne({ where: { id: episodeId } });
    if (!episode) return null;
    const later = await this.episodes.find({
      where: { seasonId: episode.seasonId, episodeNumber: MoreThan(episode.episodeNumber) },
      order: { episodeNumber: 'ASC' },
    });
    const fromSeason = await this.firstFileForEpisodes(later, scope);
    if (fromSeason) return fromSeason;
    const season = await this.seasons.findOne({ where: { id: episode.seasonId } });
    if (!season) return null;
    const nextSeasons = await this.seasons.find({
      where: { seriesId: season.seriesId, seasonNumber: MoreThan(season.seasonNumber) },
      order: { seasonNumber: 'ASC' },
    });
    for (const nextSeason of nextSeasons) {
      const episodes = await this.episodes.find({
        where: { seasonId: nextSeason.id },
        order: { episodeNumber: 'ASC' },
      });
      const hit = await this.firstFileForEpisodes(episodes, scope);
      if (hit) return hit;
    }
    return null;
  }

  private async firstFileForEpisodes(episodes: Episode[], scope: IAccessScope) {
    for (const episode of episodes) {
      const files = await this.files.find({ where: { episodeId: episode.id } });
      const file = files.find((row) => accessSees(scope, 'files', row.id));
      if (file) return { fileId: file.id, title: episode.title };
    }
    return null;
  }

  @Get('stream/:fileId')
  async stream(@Param('fileId') fileId: string, @CurrentUser() user: IAuthUser, @Req() req: Request, @Res() res: Response) {
    const file = await this.files.findOne({ where: { id: fileId } });
    if (!file || !fs.existsSync(file.path)) throw new NotFoundException('File not found');
    await this.access.fileAssert(user, file.id);
    const stat = fs.statSync(file.path);
    const range = req.headers.range;
    const mime = mimeFor(file.path);
    if (!range) {
      res.setHeader('Content-Length', stat.size);
      res.setHeader('Content-Type', mime);
      res.setHeader('Accept-Ranges', 'bytes');
      fs.createReadStream(file.path).pipe(res);
      return;
    }
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : stat.size - 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', end - start + 1);
    res.setHeader('Content-Type', mime);
    fs.createReadStream(file.path, { start, end }).pipe(res);
  }

  @Get('hls/:sessionId/:name')
  async hls(
    @Param('sessionId') sessionId: string,
    @Param('name') name: string,
    @Res() res: Response,
  ) {
    await this.transcode.touch(sessionId);
    const safe = path.basename(name);
    const dest = path.join(this.transcode.sessionDir(sessionId), safe);
    if (!fs.existsSync(dest)) throw new NotFoundException('Segment not found');
    if (safe.endsWith('.m3u8')) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store');
    } else if (safe.endsWith('.ts')) {
      res.setHeader('Content-Type', 'video/mp2t');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else if (safe.endsWith('.m4s') || safe.endsWith('.mp4')) {
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    fs.createReadStream(dest).pipe(res);
  }

  @Get('audio/:trackId')
  async audio(
    @Param('trackId') trackId: string,
    @Query('bitrate') bitrateRaw: string,
    @Query('start') startRaw: string,
    @Query('format') formatRaw: string,
    @Query('aac') aacRaw: string,
    @CurrentUser() user: IAuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // ?aac=0: the player can't decode AAC/ALAC (the Qt app's browser), so .m4a/.aac files are
    // converted to MP3 below instead of being sent as they are.
    const playerHasAac = aacRaw !== '0';
    const track = await this.tracks.findOne({ where: { id: trackId }, relations: ['files'] });
    if (!track || !track.files?.length) throw new NotFoundException('Track not found');
    // The same track can have a file in a shared and in a restricted library: play one this user may.
    const scope = await this.access.scope(user);
    const file = track.files.find((row) => accessSees(scope, 'files', row.id)) || track.files[0];
    await this.access.fileAssert(user, file.id);
    const ext = path.extname(file.path).toLowerCase();
    const bitrate = [128, 192, 256, 320].includes(Number(bitrateRaw)) ? Number(bitrateRaw) : 0;
    const start = Number(startRaw) || 0;
    // ?format=aac: AAC instead of MP3 (the app's Data saver), 128 kbps unless asked otherwise.
    if (formatRaw === 'aac') {
      const aacBitrate = bitrate || 128;
      if (start < 1) {
        const cached = this.transcode.cachedAacPath(track.id, aacBitrate);
        try {
          await this.transcode.aacCacheBuild(file.path, cached, aacBitrate);
          sendRangedFile(cached, req, res);
          return;
        } catch {
          /* live encode below */
        }
      }
      const aacArgs = await this.transcode.aacStreamArgs(file.path, aacBitrate, start);
      const aacChild = spawn(this.ffmpeg.ffmpegGet(), aacArgs, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      res.setHeader('Content-Type', 'audio/aac');
      aacChild.stdout.pipe(res);
      res.on('close', () => {
        try { aacChild.kill('SIGKILL'); } catch { /* ignore */ }
      });
      return;
    }
    const direct = DIRECT_AUDIO_EXT.has(ext) && (playerHasAac || !AAC_AUDIO_EXT.has(ext));
    if (!bitrate && start < 1 && direct && fs.existsSync(file.path)) {
      sendRangedFile(file.path, req, res);
      return;
    }
    const useBitrate = bitrate || 320;
    if (start < 1) {
      const cached = this.transcode.cachedMp3Path(track.id, useBitrate);
      try {
        await this.transcode.mp3CacheBuild(file.path, cached, useBitrate);
        sendRangedFile(cached, req, res);
        return;
      } catch {
        /* live encode */
      }
    }
    await this.ffmpeg.resolve();
    const args = await this.transcode.mp3StreamArgs(file.path, useBitrate, start);
    const child = spawn(this.ffmpeg.ffmpegGet(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    res.setHeader('Content-Type', 'audio/mpeg');
    child.stdout.pipe(res);
    res.on('close', () => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    });
  }

  /**
   * A part of an Audio library collection (audiobook chapter, radio episode). MP3 / M4A / M4B and
   * the other formats browsers play are sent as they are, with ranges (seeking, resume); anything
   * else is converted to MP3 once and cached.
   */
  @Get('audio-library/parts/:partId/stream')
  async audioPart(@Param('partId') partId: string, @CurrentUser() user: IAuthUser, @Req() req: Request, @Res() res: Response) {
    const file = await this.files.findOne({ where: { audioPartId: partId } });
    if (!file || !fs.existsSync(file.path)) throw new NotFoundException('Part not found');
    await this.access.partAssert(user, partId);
    const ext = path.extname(file.path).toLowerCase();
    if (ext === '.mp3' && mp3IsRiffWrapped(file.path)) {
      const unwrapped = this.transcode.cachedMp3Path(`audio-${partId}`, 0);
      await this.transcode.mp3UnwrapCacheBuild(file.path, unwrapped);
      sendRangedFile(unwrapped, req, res);
      return;
    }
    if (DIRECT_AUDIO_EXT.has(ext) || ext === '.m4b') {
      sendRangedFile(file.path, req, res);
      return;
    }
    const cached = this.transcode.cachedMp3Path(`audio-${partId}`, 128);
    await this.ffmpeg.resolve();
    await this.transcode.mp3CacheBuild(file.path, cached, 128);
    sendRangedFile(cached, req, res);
  }

  private async audioTracksFor(file: MediaFile): Promise<IAudioTrack[]> {
    let tracks = this.ffmpeg.audioTracksFromFile(file);
    if (!this.ffmpeg.audioTracksNeedRefresh(tracks) || !fs.existsSync(file.path)) return tracks;
    try {
      const probe = await this.ffmpeg.probe(file.path);
      tracks = probe.audioTracks;
      file.ffprobeJson = JSON.stringify(probe.raw);
      file.audioCodecs = JSON.stringify(probe.audioCodecs);
      await this.files.save(file);
    } catch {
      /* keep scanned tracks */
    }
    return tracks;
  }
}

const mimeFor = (filePath: string): string => {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.m4b': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.wav': 'audio/wav',
  };
  return map[ext] || 'application/octet-stream';
};

/** An MP3 in a WAV (RIFF) wrapper, possibly behind an ID3 tag (old radio rips). */
const mp3IsRiffWrapped = (filePath: string): boolean => {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(10);
    fs.readSync(fd, head, 0, 10, 0);
    let offset = 0;
    if (head.toString('latin1', 0, 3) === 'ID3') {
      // Synchsafe tag size, plus the 10-byte header (and a 10-byte footer when flagged).
      offset = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14 | (head[8] & 0x7f) << 7 | (head[9] & 0x7f));
      if (head[5] & 0x10) offset += 10;
    }
    const magic = Buffer.alloc(4);
    fs.readSync(fd, magic, 0, 4, offset);
    return magic.toString('latin1') === 'RIFF';
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
};

const sendRangedFile = (filePath: string, req: Request, res: Response) => {
  const stat = fs.statSync(filePath);
  const mime = mimeFor(filePath);
  const range = req.headers.range;
  if (!range) {
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Type', mime);
    res.setHeader('Accept-Ranges', 'bytes');
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  const match = /bytes=(\d+)-(\d*)/.exec(range);
  const start = match ? Number(match[1]) : 0;
  const end = match && match[2] ? Number(match[2]) : stat.size - 1;
  const last = Math.max(stat.size - 1, 0);
  const from = Math.max(0, Math.min(start, last));
  const to = Math.max(from, Math.min(end, last));
  res.status(206);
  res.setHeader('Content-Range', `bytes ${from}-${to}/${stat.size}`);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', to - from + 1);
  res.setHeader('Content-Type', mime);
  fs.createReadStream(filePath, { start: from, end: to }).pipe(res);
};
