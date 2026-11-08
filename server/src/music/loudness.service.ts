import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import fs from 'fs';
import { parseFile } from 'music-metadata';
import { DataSource } from 'typeorm';
import { mapPool } from '../common/limit';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';

/** ReplayGain 2.0 reference level. */
const RG_REFERENCE_LUFS = -18;
const RECHECK_MS = 30 * 60_000;
const BATCH = 200;

/**
 * Loudness per track for the app's loudness leveling: ReplayGain tags when present (instant),
 * otherwise measured with ffmpeg's EBU R128 filter in the background (shares ffmpeg's
 * analysis concurrency with the other tasks). New tracks are picked up every 30 minutes.
 */
@Injectable()
export class LoudnessService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LoudnessService.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(@InjectDataSource() private readonly db: DataSource, private readonly ffmpeg: FfmpegService) {}

  onModuleInit() {
    this.timer = setTimeout(() => void this.run(), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    let done = 0;
    let measured = 0;
    let offline = 0;
    let after = '';
    try {
      for (;;) {
        // Keyset by id: tracks skipped this run (file not reachable) stay NULL without being re-read.
        const rows: Array<{ id: string; path: string | null }> = await this.db.query(`
          SELECT t.id, (SELECT f.path FROM media_files f WHERE f.trackId = t.id LIMIT 1) AS path
            FROM tracks t WHERE t.loudnessSource IS NULL AND t.id > ? ORDER BY t.id LIMIT ?`, [after, BATCH]);
        if (!rows.length) break;
        after = rows[rows.length - 1].id;
        await mapPool(rows, 2, async (row) => {
          // Drive offline: leave it for the next run rather than recording "no loudness".
          if (row.path && !fs.existsSync(row.path)) {
            offline += 1;
            return;
          }
          // A reachable file ffmpeg can't measure is recorded as '' (rechecked every 30 min, so no retry).
          const result = await this.analyse(row.path);
          if (result?.source === 'ebur128') measured += 1;
          await this.db.query('UPDATE tracks SET loudness = ?, truePeak = ?, loudnessSource = ? WHERE id = ?', [
            result?.loudness ?? null, result?.truePeak ?? null, result?.source ?? '', row.id,
          ]);
          done += 1;
        });
      }
      if (done) this.logger.log(`loudness: ${done} tracks (${measured} measured with ffmpeg, the rest from ReplayGain tags)`);
      if (offline) this.logger.warn(`loudness: ${offline} track file(s) not reachable, will retry`);
    } catch (err) {
      this.logger.warn(`loudness: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.running = false;
      this.timer = setTimeout(() => void this.run(), RECHECK_MS);
    }
  }

  private async analyse(filePath: string | null): Promise<{ loudness: number; truePeak: number; source: 'tags' | 'ebur128' } | null> {
    if (!filePath) return null;
    try {
      const meta = await parseFile(filePath, { duration: false, skipCovers: true });
      const gain = meta.common.replaygain_track_gain?.dB;
      if (typeof gain === 'number' && Number.isFinite(gain)) {
        const peakRatio = meta.common.replaygain_track_peak?.ratio;
        const truePeak = typeof peakRatio === 'number' && peakRatio > 0 ? 20 * Math.log10(peakRatio) : 0;
        return { loudness: RG_REFERENCE_LUFS - gain, truePeak, source: 'tags' };
      }
    } catch {
      /* no readable tags: measure */
    }
    try {
      const measuredValue = await this.ffmpeg.loudnessMeasure(filePath);
      return measuredValue ? { ...measuredValue, source: 'ebur128' } : null;
    } catch {
      return null;
    }
  }
}
