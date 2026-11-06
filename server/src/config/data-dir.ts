import fs from 'fs';
import os from 'os';
import path from 'path';

export const dataDirGet = (): string => {
  const fromEnv = process.env.MEDIA_NINJA_DATA;
  if (fromEnv) return fromEnv;
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'media-ninja');
};

export const fingerprintsDirGet = (): string => path.join(dataDirGet(), 'fingerprints');

export const dataDirEnsure = (): string => {
  const dir = dataDirGet();
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'transcode'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'audio-cache'), { recursive: true });
  fs.mkdirSync(fingerprintsDirGet(), { recursive: true });
  return dir;
};
