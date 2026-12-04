import { NestFactory } from '@nestjs/core';
import { CorsOptionsDelegate } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { Request } from 'express';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { ActivityLogger } from './activity/activity.logger';
import { AppModule } from './app.module';
import { originIsTrusted } from './common/network';
import { appConfigResolved } from './config/app-config';
import { dataDirEnsure } from './config/data-dir';
import { mediaActivityMiddleware } from './updates/media-activity';
import { discoveryStart } from './config/discovery';

/** server/package.json's version (dist/main.js sits in server/dist). */
const serverVersion = () => {
  try {
    return String((JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')) as { version?: unknown }).version || '');
  } catch {
    return '';
  }
};

async function bootstrap() {
  dataDirEnsure();
  // libvips keeps the last 20 images it read open (memory-mapped). On Windows a mapped file can't
  // be rewritten (open fails with UNKNOWN / ERROR_USER_MAPPED_FILE), so replacing artwork that had
  // just been resized for /api/images failed. Resized copies are cached on disk anyway.
  sharp.cache({ files: 0 });
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get(ActivityLogger));
  const config = appConfigResolved();

  app.use(cookieParser());
  // When something last streamed: a self-update waits for a quiet moment (updates.service.ts).
  app.use(mediaActivityMiddleware);
  app.use(compression({
    filter: (req, res) => {
      if (req.headers.accept === 'text/event-stream') return false;
      return compression.filter(req, res);
    },
  }));
  // Cookies cross origins only for the server's own address and localhost dev servers. Everyone
  // else (KageAmp, kage-mobile, a packaged webOS app with origin `null`) uses a Bearer token and
  // gets plain CORS without credentials, so a random web page can't act with a browser's session.
  const cors: CorsOptionsDelegate<Request> = (req, callback) => {
    const trusted = originIsTrusted(req.headers.origin, req.headers.host);
    callback(null, trusted ? { origin: true, credentials: true } : { origin: '*', credentials: false });
  };
  app.enableCors(cors);
  app.useGlobalPipes(new ValidationPipe({ whitelist: false, transform: true }));

  const brandAssets = path.resolve(__dirname, '../assets');
  if (fs.existsSync(brandAssets)) {
    app.useStaticAssets(brandAssets, { prefix: '/assets' });
  }

  // kage-tv: the 10-foot UI (remote, gamepad), for the desktop app's Big Picture mode and
  // browsers at /tv. Registered before the web UI's catch-all; checked per request, so a first
  // build shows up without a restart.
  const tvDist = path.resolve(__dirname, '../../kage-tv/dist');
  const tvApp = app.getHttpAdapter().getInstance();
  app.useStaticAssets(tvDist, { prefix: '/tv/' });
  tvApp.get(/^\/tv(\/.*)?$/, (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const index = path.join(tvDist, 'index.html');
    if (fs.existsSync(index)) res.sendFile(index);
    else res.status(404).type('text/plain').send('Kage TV is not built. Run npm run build -w kage-tv.');
  });

  const webDist = path.resolve(__dirname, '../../web/dist');
  if (fs.existsSync(webDist)) {
    app.useStaticAssets(webDist);
    const expressApp = app.getHttpAdapter().getInstance();
    expressApp.get(/^(?!\/api).*/, (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  } else {
    Logger.warn(`UI bundle missing at ${webDist}. Run npm run build -w web, then restart the backend.`, 'Bootstrap');
  }

  await app.listen(config.port, '0.0.0.0');
  Logger.log(`\x1b[38;5;208mMedia Ninja listening on http://0.0.0.0:${config.port}\x1b[0m`, 'Bootstrap');
  discoveryStart(config.port, serverVersion());
}

bootstrap();
