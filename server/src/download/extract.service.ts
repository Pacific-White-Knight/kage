import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { downloadConfigRead } from './download-config';

const WRONG_PASSWORD = /wrong password|incorrect password|encrypted/i;

export interface IExtractResult {
  ok: boolean;
  needsPassword: boolean;
  error?: string;
  password?: string;
}

@Injectable()
export class ExtractService {
  private readonly logger = new Logger(ExtractService.name);
  private sevenZipCached: string | null = null;
  private sevenZipVersionCached: string | null = null;

  async sevenZipFind(): Promise<string | null> {
    if (this.sevenZipCached && fs.existsSync(this.sevenZipCached)) return this.sevenZipCached;
    const cfg = downloadConfigRead();
    const candidates = [
      cfg.sevenZipPath,
      '7z',
      '7za',
      'C:\\Program Files\\7-Zip\\7z.exe',
      'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    ].filter(Boolean);
    for (const bin of candidates) {
      const ok = await this.sevenZipProbe(bin);
      if (ok) {
        this.sevenZipCached = bin;
        return bin;
      }
    }
    return null;
  }

  cacheClear() {
    this.sevenZipCached = null;
    this.sevenZipVersionCached = null;
  }

  async sevenZipVersion(): Promise<string | null> {
    if (this.sevenZipVersionCached) return this.sevenZipVersionCached;
    const bin = await this.sevenZipFind();
    if (!bin) return null;
    const version = await this.sevenZipVersionProbe(bin);
    this.sevenZipVersionCached = version;
    return version;
  }

  archiveLead(files: string[]): string | null {
    const names = files.filter((file) => fs.existsSync(file));
    const part1 = names.find((file) => /\.part0*1\.rar$/i.test(file));
    if (part1) return part1;
    const vol1 = names.find((file) => /\.(7z|zip)\.001$/i.test(file));
    if (vol1) return vol1;
    const rar = names.find((file) => /\.rar$/i.test(file) && !/\.part\d+\.rar$/i.test(file));
    if (rar) return rar;
    const seven = names.find((file) => /\.7z$/i.test(file) && !/\.7z\.\d{3}$/i.test(file));
    if (seven) return seven;
    const zip = names.find((file) => /\.zip$/i.test(file) && !/\.zip\.\d{3}$/i.test(file));
    if (zip) return zip;
    return null;
  }

  /** Tries `passwords` in order ('' = none) until one opens the archive. */
  async extract(
    archivePath: string,
    destDir: string,
    passwords: string[],
    onPercent: (pct: number) => void,
    signal?: AbortSignal,
  ): Promise<IExtractResult> {
    const bin = await this.sevenZipFind();
    if (!bin) return { ok: false, needsPassword: false, error: '7-Zip was not found. Set the path in Downloader settings.' };
    fs.mkdirSync(destDir, { recursive: true });
    const unique = [...new Set(passwords)];
    let last: IExtractResult = { ok: false, needsPassword: false, error: 'Extract failed' };
    for (const password of unique) {
      if (signal?.aborted) return { ok: false, needsPassword: false, error: 'Cancelled' };
      last = await this.extractOnce(bin, archivePath, destDir, password, onPercent, signal);
      if (last.ok) return { ...last, password: password || undefined };
      if (!last.needsPassword) return last;
    }
    return { ok: false, needsPassword: true, error: last.error || 'Archive needs a password' };
  }

  private sevenZipProbe(bin: string): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const child = spawn(bin, ['-h'], { windowsHide: true, stdio: 'ignore' });
        child.on('error', () => resolve(false));
        child.on('close', (code) => resolve(code === 0 || code === 7));
      } catch {
        resolve(false);
      }
    });
  }

  private sevenZipVersionProbe(bin: string): Promise<string | null> {
    return new Promise((resolve) => {
      try {
        const child = spawn(bin, ['-h'], { windowsHide: true });
        let out = '';
        child.stdout?.on('data', (chunk) => { out += chunk.toString('utf8'); });
        child.stderr?.on('data', (chunk) => { out += chunk.toString('utf8'); });
        child.on('error', () => resolve(null));
        child.on('close', () => {
          const match = out.match(/7-Zip(?:\s+\[[^\]]+\])?\s+([0-9][0-9.\s\w()-]*)/i);
          resolve(match ? `7-Zip ${match[1].trim().split('\n')[0]}` : (out.trim().split('\n')[0] || null));
        });
      } catch {
        resolve(null);
      }
    });
  }

  private extractOnce(
    bin: string,
    archivePath: string,
    destDir: string,
    password: string,
    onPercent: (pct: number) => void,
    signal?: AbortSignal,
  ): Promise<IExtractResult> {
    return new Promise((resolve) => {
      // Always -p, even empty, and no stdin: without it 7-Zip asks for an encrypted archive's
      // password and waits forever.
      const args = ['x', '-y', '-bsp1', `-p${password}`, `-o${destDir}`, archivePath];
      const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      const onAbort = () => {
        try { child.kill(); } catch { /* ignore */ }
      };
      signal?.addEventListener('abort', onAbort);
      const take = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        out += text;
        const hits = [...text.matchAll(/(\d{1,3})\s*%/g)];
        const last = hits[hits.length - 1];
        if (last) onPercent(Math.min(100, Number(last[1])));
      };
      child.stdout?.on('data', take);
      child.stderr?.on('data', take);
      child.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        this.logger.warn(`7-Zip spawn failed: ${err.message}`);
        resolve({ ok: false, needsPassword: false, error: err.message });
      });
      child.on('close', (code) => {
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) {
          resolve({ ok: false, needsPassword: false, error: 'Cancelled' });
          return;
        }
        if (code === 0) {
          onPercent(100);
          resolve({ ok: true, needsPassword: false });
          return;
        }
        const needsPassword = WRONG_PASSWORD.test(out);
        resolve({
          ok: false,
          needsPassword,
          error: needsPassword ? 'Wrong password' : (out.trim().slice(-400) || `7-Zip exited ${code}`),
        });
      });
    });
  }
}

export const archivePartName = (filePath: string): boolean => {
  const base = path.basename(filePath).toLowerCase();
  if (/\.(rar|r\d{2}|7z|zip|par2|sfv|nfo|txt|url|jpg|jpeg|png|gif|part)$/.test(base)) return true;
  if (/\.7z\.\d{3}$/.test(base) || /\.zip\.\d{3}$/.test(base)) return true;
  return false;
};
