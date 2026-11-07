import { Injectable } from '@nestjs/common';
import { IHostAdapter } from './host-adapter';
import { RapidgatorAdapter } from './rapidgator';

@Injectable()
export class HostRegistry {
  private readonly adapters: IHostAdapter[] = [new RapidgatorAdapter()];

  list(): IHostAdapter[] {
    return this.adapters;
  }

  byId(id: string): IHostAdapter | null {
    return this.adapters.find((row) => row.id === id) || null;
  }

  match(url: string): { adapter: IHostAdapter; fileId: string } | null {
    for (const adapter of this.adapters) {
      const hit = adapter.matchUrl(url);
      if (hit) return { adapter, fileId: hit.fileId };
    }
    return null;
  }
}
