export interface IHostAccount {
  username: string;
  password: string;
}

export interface IHostSession {
  token: string;
}

export interface IHostFileInfo {
  online: boolean;
  fileId: string;
  name: string | null;
  size: number | null;
  error?: string;
}

export class HostAuthError extends Error {
  constructor(message: string, readonly needsCode = false) {
    super(message);
    this.name = 'HostAuthError';
  }
}

export interface IHostAdapter {
  id: string;
  label: string;
  matchUrl(url: string): { fileId: string } | null;
  login(account: IHostAccount, code?: string): Promise<IHostSession>;
  sessionValid(session: IHostSession): Promise<boolean>;
  fileInfo(session: IHostSession, url: string, fileId: string): Promise<IHostFileInfo>;
  directUrl(session: IHostSession, fileId: string): Promise<string>;
}
