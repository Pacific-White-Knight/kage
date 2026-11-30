import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { IAuthUser } from '../auth/auth.types';
import { UserRole } from '../common/enums';
import {
  ACCESS_ALL, AccessKind, IAccessScope, accessFilter, accessHiddenRoots, accessScopeBuild, accessSees,
} from './library-access';

/**
 * How long a member's scope is reused. Short: a page fires several requests at once, and a scan
 * adding to a restricted library shows up for others within seconds at most (streams and file
 * lookups check the file's library directly, so they're never stale).
 */
const SCOPE_TTL_MS = 5000;

@Injectable()
export class AccessService {
  private readonly cache = new Map<string, { at: number; scope: Promise<IAccessScope> }>();

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  private query = (sql: string, params: unknown[] = []) => this.db.query(sql, params) as Promise<Array<Record<string, unknown>>>;

  /** What this user can't see. Admins (and anyone given every library) get ACCESS_ALL. */
  scope(user: Pick<IAuthUser, 'id' | 'role'> | null | undefined): Promise<IAccessScope> {
    if (!user || user.role === UserRole.ADMIN) return Promise.resolve(ACCESS_ALL);
    const hit = this.cache.get(user.id);
    if (hit && Date.now() - hit.at < SCOPE_TTL_MS) return hit.scope;
    const scope = accessHiddenRoots(this.query, user.id).then((roots) => accessScopeBuild(this.query, roots));
    this.cache.set(user.id, { at: Date.now(), scope });
    scope.catch(() => this.cache.delete(user.id));
    return scope;
  }

  /** Who sees what changed (library access edited, user added / removed). */
  invalidate() {
    this.cache.clear();
  }

  /** Throws 404 (not 403: a hidden title doesn't exist for this user) when the item is hidden. */
  async assert(user: Pick<IAuthUser, 'id' | 'role'>, kind: AccessKind, id: string) {
    const scope = await this.scope(user);
    if (!accessSees(scope, kind, id)) throw new NotFoundException();
    return scope;
  }

  /**
   * A file the user may stream: checked against the file's own library, not the cached scope, so
   * a file scanned a moment ago into a restricted library is never served to the wrong person.
   */
  async fileAssert(user: Pick<IAuthUser, 'id' | 'role'>, fileId: string) {
    if (user.role === UserRole.ADMIN) return;
    const rows = await this.query(
      `SELECT 1 FROM media_files f JOIN library_roots r ON r.id = f.libraryRootId
        WHERE f.id = ? AND r.access = 'restricted'
          AND r.id NOT IN (SELECT libraryRootId FROM library_root_users WHERE userId = ?)`,
      [fileId, user.id],
    );
    if (rows.length) throw new NotFoundException();
  }

  /** Same for an audiobook / radio part (checked through its collection's library). */
  async partAssert(user: Pick<IAuthUser, 'id' | 'role'>, partId: string) {
    if (user.role === UserRole.ADMIN) return;
    const rows = await this.query(
      `SELECT 1 FROM audio_parts p JOIN audio_collections c ON c.id = p.collectionId JOIN library_roots r ON r.id = c.libraryRootId
        WHERE p.id = ? AND r.access = 'restricted'
          AND r.id NOT IN (SELECT libraryRootId FROM library_root_users WHERE userId = ?)`,
      [partId, user.id],
    );
    if (rows.length) throw new NotFoundException();
  }

  /** A music track: visible when at least one of its files is. */
  async trackAssert(user: Pick<IAuthUser, 'id' | 'role'>, trackId: string) {
    if (user.role === UserRole.ADMIN) return;
    const rows = await this.query(
      `SELECT SUM(CASE WHEN r.access = 'restricted'
                        AND r.id NOT IN (SELECT libraryRootId FROM library_root_users WHERE userId = ?) THEN 0 ELSE 1 END) AS seen,
              COUNT(*) AS n
         FROM media_files f JOIN library_roots r ON r.id = f.libraryRootId
        WHERE f.trackId = ?`,
      [user.id, trackId],
    );
    const row = rows[0];
    if (row && Number(row.n) > 0 && Number(row.seen) === 0) throw new NotFoundException();
  }
}

export { accessFilter, accessSees };
export type { AccessKind, IAccessScope };
