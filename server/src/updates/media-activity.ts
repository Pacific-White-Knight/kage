import type { NextFunction, Request, Response } from 'express';

/**
 * When something last streamed from this server (a video file, an HLS segment, a live channel, an
 * audiobook part). A self-update restarts the server, so it waits until nobody is playing.
 */
let lastAt = 0;

const MEDIA = /^\/api\/(stream\/|hls\/|files\/|audio-library\/parts\/[^/]+\/stream|livetv\/(relay\/|channels\/[^/]+\/(stream|remux)))/;

export const mediaActivityMiddleware = (req: Request, _res: Response, next: NextFunction) => {
  if (MEDIA.test(req.path)) lastAt = Date.now();
  next();
};

export const mediaActivityLast = () => lastAt;
