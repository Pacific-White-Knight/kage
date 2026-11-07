import { Injectable } from '@nestjs/common';
import { downloadAccountGet } from '../download-config';
import { HostAuthError, IHostAdapter, IHostSession } from './host-adapter';

const SESSION_TTL_MS = 30 * 60 * 1000;

@Injectable()
export class HostSessionService {
  private readonly cache = new Map<string, { session: IHostSession; at: number }>();

  invalidate(hostId: string) {
    this.cache.delete(hostId);
  }

  async sessionGet(adapter: IHostAdapter, code?: string): Promise<IHostSession> {
    const account = downloadAccountGet(adapter.id);
    if (!account) throw new HostAuthError(`No ${adapter.label} account saved`);
    const cached = this.cache.get(adapter.id);
    if (cached && Date.now() - cached.at < SESSION_TTL_MS && !code) {
      if (await adapter.sessionValid(cached.session)) return cached.session;
      this.cache.delete(adapter.id);
    }
    const session = await adapter.login(account, code);
    this.cache.set(adapter.id, { session, at: Date.now() });
    return session;
  }
}
