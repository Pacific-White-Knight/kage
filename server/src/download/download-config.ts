import fs from 'fs';
import path from 'path';
import { dataDirEnsure, downloadsDirGet } from '../config/data-dir';

export interface IDownloadAccount {
  hostId: string;
  username: string;
  password: string;
}

export interface IArchivePassword {
  password: string;
  lastUsedAt: string | null;
  openCount: number;
}

export interface IDownloadFileConfig {
  downloadDir: string;
  moviesDir: string;
  tvDir: string;
  musicDir: string;
  packageLimit: number;
  chunkLimit: number;
  sevenZipPath: string;
  accounts: IDownloadAccount[];
  archivePasswords: IArchivePassword[];
}

const defaults = (): IDownloadFileConfig => ({
  downloadDir: downloadsDirGet(),
  moviesDir: '',
  tvDir: '',
  musicDir: '',
  packageLimit: 5,
  chunkLimit: 20,
  sevenZipPath: '',
  accounts: [],
  archivePasswords: [],
});

const configPathGet = (): string => path.join(dataDirEnsure(), 'downloads.json');

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(value)));

const passwordsNormalize = (raw: unknown): IArchivePassword[] => {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    if (typeof row === 'string') {
      const password = row.trim();
      return password ? { password, lastUsedAt: null, openCount: 0 } : null;
    }
    if (row && typeof row === 'object' && 'password' in row) {
      const password = String((row as IArchivePassword).password || '').trim();
      if (!password) return null;
      return {
        password,
        lastUsedAt: (row as IArchivePassword).lastUsedAt || null,
        openCount: Number((row as IArchivePassword).openCount) || 0,
      };
    }
    return null;
  }).filter((row): row is IArchivePassword => Boolean(row));
};

export const downloadConfigRead = (): IDownloadFileConfig => {
  const filePath = configPathGet();
  const base = defaults();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(base, null, 2));
    fs.mkdirSync(base.downloadDir, { recursive: true });
    return base;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<IDownloadFileConfig> & { archivePasswords?: unknown };
    const next: IDownloadFileConfig = {
      ...base,
      ...parsed,
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts.filter((row) => row?.hostId) : [],
      archivePasswords: passwordsNormalize(parsed.archivePasswords),
      packageLimit: clamp(Number(parsed.packageLimit ?? base.packageLimit), 1, 10),
      chunkLimit: clamp(Number(parsed.chunkLimit ?? base.chunkLimit), 1, 40),
      downloadDir: String(parsed.downloadDir || base.downloadDir),
      moviesDir: String(parsed.moviesDir || ''),
      tvDir: String(parsed.tvDir || ''),
      musicDir: String(parsed.musicDir || ''),
      sevenZipPath: String(parsed.sevenZipPath || ''),
    };
    if (next.downloadDir) fs.mkdirSync(next.downloadDir, { recursive: true });
    return next;
  } catch {
    return base;
  }
};

export const downloadConfigWrite = (patch: Partial<IDownloadFileConfig>): IDownloadFileConfig => {
  const current = downloadConfigRead();
  const next: IDownloadFileConfig = {
    ...current,
    ...patch,
    accounts: patch.accounts ?? current.accounts,
    archivePasswords: patch.archivePasswords ?? current.archivePasswords,
    packageLimit: patch.packageLimit !== undefined ? clamp(Number(patch.packageLimit), 1, 10) : current.packageLimit,
    chunkLimit: patch.chunkLimit !== undefined ? clamp(Number(patch.chunkLimit), 1, 40) : current.chunkLimit,
  };
  if (next.downloadDir) fs.mkdirSync(next.downloadDir, { recursive: true });
  fs.writeFileSync(configPathGet(), JSON.stringify(next, null, 2));
  return next;
};

export const downloadAccountGet = (hostId: string): IDownloadAccount | null => {
  const row = downloadConfigRead().accounts.find((item) => item.hostId === hostId);
  if (!row?.username || !row.password) return null;
  return row;
};

export const downloadAccountSave = (hostId: string, username: string, password?: string): IDownloadFileConfig => {
  const current = downloadConfigRead();
  const existing = current.accounts.find((row) => row.hostId === hostId);
  const nextAccounts = current.accounts.filter((row) => row.hostId !== hostId);
  nextAccounts.push({
    hostId,
    username: username.trim() || existing?.username || '',
    password: password?.trim() ? password.trim() : (existing?.password || ''),
  });
  return downloadConfigWrite({ accounts: nextAccounts });
};

export const archivePasswordRemember = (password: string): IDownloadFileConfig => {
  const value = password.trim();
  if (!value) return downloadConfigRead();
  const current = downloadConfigRead();
  const existing = current.archivePasswords.find((row) => row.password === value);
  const rest = current.archivePasswords.filter((row) => row.password !== value);
  const next: IArchivePassword = {
    password: value,
    lastUsedAt: new Date().toISOString(),
    openCount: (existing?.openCount || 0) + 1,
  };
  return downloadConfigWrite({ archivePasswords: [next, ...rest] });
};

export const archivePasswordAdd = (password: string): IDownloadFileConfig => {
  const value = password.trim();
  if (!value) return downloadConfigRead();
  const current = downloadConfigRead();
  if (current.archivePasswords.some((row) => row.password === value)) return current;
  return downloadConfigWrite({
    archivePasswords: [...current.archivePasswords, { password: value, lastUsedAt: null, openCount: 0 }],
  });
};

export const archivePasswordRemove = (index: number): IDownloadFileConfig => {
  const current = downloadConfigRead();
  if (index < 0 || index >= current.archivePasswords.length) return current;
  const next = current.archivePasswords.filter((_, i) => i !== index);
  return downloadConfigWrite({ archivePasswords: next });
};

export const archivePasswordList = (): string[] => downloadConfigRead().archivePasswords.map((row) => row.password);
