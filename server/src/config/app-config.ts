import fs from 'fs';
import path from 'path';
import { dataDirEnsure } from './data-dir';
import { envGet } from './env';

export interface IAppFileConfig {
  port: number;
  tmdbApiKey: string;
  omdbApiKey: string;
  ffmpegPath: string;
  ffprobePath: string;
}

export const DEFAULT_PORT = 18470;

const defaults: IAppFileConfig = {
  port: DEFAULT_PORT,
  tmdbApiKey: '',
  omdbApiKey: '',
  ffmpegPath: '',
  ffprobePath: '',
};

const configPathGet = (): string => path.join(dataDirEnsure(), 'config.json');

export const appConfigRead = (): IAppFileConfig => {
  const filePath = configPathGet();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(defaults, null, 2));
    return { ...defaults };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<IAppFileConfig>;
    return { ...defaults, ...parsed };
  } catch {
    return { ...defaults };
  }
};

export const appConfigWrite = (patch: Partial<IAppFileConfig>): IAppFileConfig => {
  const next = { ...appConfigRead(), ...patch };
  fs.writeFileSync(configPathGet(), JSON.stringify(next, null, 2));
  return next;
};

export const appConfigResolved = (): IAppFileConfig => {
  const file = appConfigRead();
  return {
    port: Number(envGet('PORT') || file.port || DEFAULT_PORT),
    tmdbApiKey: process.env.TMDB_API_KEY || file.tmdbApiKey || '',
    omdbApiKey: process.env.OMDB_API_KEY || file.omdbApiKey || '',
    ffmpegPath: process.env.FFMPEG_PATH || file.ffmpegPath || '',
    ffprobePath: process.env.FFPROBE_PATH || file.ffprobePath || '',
  };
};

export const tmdbKeySourceGet = (): 'env' | 'file' | null => {
  if (process.env.TMDB_API_KEY) return 'env';
  if (appConfigRead().tmdbApiKey) return 'file';
  return null;
};

export const secretMask = (value: string): string | null => {
  const key = value.trim();
  if (!key) return null;
  if (key.length <= 8) return '•'.repeat(key.length);
  return `${key.slice(0, 4)}${'•'.repeat(Math.min(12, key.length - 8))}${key.slice(-4)}`;
};
