/**
 * Purchase-store links on a movie or show (provider_titles). Separate from the TMDB payload
 * stored on the row as providerJson.
 */
import { ILibraryStore, libraryStoreFrom } from './catalog';

type Query = (sql: string, params?: unknown[]) => Promise<any[]>;

const COLUMN = { movieId: 'movieId', seriesId: 'seriesId' } as const;

const pushStore = (list: ILibraryStore[], providerId: unknown, watchUrl: unknown) => {
  const store = libraryStoreFrom(providerId, watchUrl);
  if (!store || list.some((item) => item.id === store.id)) return;
  list.push(store);
};

export const storesForItem = async (query: Query, column: keyof typeof COLUMN, id: string): Promise<ILibraryStore[]> => {
  const rows = await query(
    `SELECT providerId, watchUrl FROM provider_titles WHERE ${COLUMN[column]} = ? ORDER BY createdAt ASC`,
    [id],
  );
  const stores: ILibraryStore[] = [];
  for (const row of rows) pushStore(stores, row.providerId, row.watchUrl);
  return stores;
};

/** Every linked title, grouped by movie or series id. One query for a library page. */
export const storesByColumn = async (query: Query, column: keyof typeof COLUMN): Promise<Map<string, ILibraryStore[]>> => {
  const col = COLUMN[column];
  const rows = await query(
    `SELECT ${col} AS itemId, providerId, watchUrl FROM provider_titles WHERE ${col} IS NOT NULL ORDER BY createdAt ASC`,
  );
  const map = new Map<string, ILibraryStore[]>();
  for (const row of rows) {
    const itemId = typeof row.itemId === 'string' ? row.itemId : '';
    if (!itemId) continue;
    const list = map.get(itemId) || [];
    pushStore(list, row.providerId, row.watchUrl);
    map.set(itemId, list);
  }
  return map;
};
