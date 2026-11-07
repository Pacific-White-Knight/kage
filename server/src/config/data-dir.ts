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

export const downloadsDirGet = (): string => path.join(dataDirGet(), 'downloads');

/** Local copies of the audio windows used for intro/credits analysis (read once from the library). */
export const segmentAudioDirGet = (): string => path.join(dataDirGet(), 'audio-cache', 'segments');

export const dataDirEnsure = (): string => {
  const dir = dataDirGet();
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'transcode'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'audio-cache'), { recursive: true });
  fs.mkdirSync(fingerprintsDirGet(), { recursive: true });
  fs.mkdirSync(downloadsDirGet(), { recursive: true });
  return dir;
};
