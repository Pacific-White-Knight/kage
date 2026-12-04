import { BadRequestException, Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { FfmpegService } from './ffmpeg/ffmpeg.service';
import { TRAILER_EMBED_CSP, trailerEmbedHtml, trailerKeyValid } from './trailer/trailer-embed';

@Controller('api')
export class AppController {
  constructor(private readonly ffmpeg: FfmpegService) {}

  @Get('health')
  async health() {
    const bins = await this.ffmpeg.resolve();
    // ffmpegInstall: the tray app says "getting ffmpeg" rather than "ffmpeg missing" meanwhile.
    return { ok: true, ffmpeg: Boolean(bins.ffmpeg), ffprobe: Boolean(bins.ffprobe), ffmpegInstall: this.ffmpeg.installStatus().state };
  }

  /**
   * The YouTube trailer player page (see trailerEmbedHtml). No sign-in: it holds only the video id
   * it was asked for, and kage-mobile's WebView has no session cookie to send.
   */
  @Get('trailer-embed')
  trailerEmbed(@Query('v') key: unknown, @Res() res: Response) {
    if (!trailerKeyValid(key)) throw new BadRequestException('Unknown trailer');
    res.set({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': TRAILER_EMBED_CSP,
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // Tiny page: check for a newer one each time, so player fixes reach every client at once.
      'Cache-Control': 'no-cache',
    });
    res.send(trailerEmbedHtml(key));
  }
}
