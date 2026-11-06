import { Controller, Get } from '@nestjs/common';
import { FfmpegService } from './ffmpeg/ffmpeg.service';

@Controller('api')
export class AppController {
  constructor(private readonly ffmpeg: FfmpegService) {}

  @Get('health')
  async health() {
    const bins = await this.ffmpeg.resolve();
    return { ok: true, ffmpeg: Boolean(bins.ffmpeg), ffprobe: Boolean(bins.ffprobe) };
  }
}
