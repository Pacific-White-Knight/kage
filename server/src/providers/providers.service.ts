import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { ItemKind } from '../common/enums';
import { dataDirEnsure } from '../config/data-dir';
import {
  Episode, MediaFile, Movie, PlaybackState, ProviderConnection, ProviderTitle, Series,
} from '../entities';
import { TmdbService } from '../metadata/tmdb.service';
import { MatchService } from '../scan/match.service';
import { IProviderDef, PROVIDERS, providerById } from './catalog';
import {
  IImportedTitle, ImportParseError, importMatchPick, importTitleKey, libraryTextParse,
} from './library-import';

export interface IProviderSyncResult {
  added: number;
  already: number;
  unmatched: number;
}

interface IResolvedHit {
  kind: 'movie' | 'tv';
  tmdbId: number;
  title: string;
  year: number | null;
}

@Injectable()
export class ProvidersService {
  private readonly logger = new Logger(ProvidersService.name);
  /** One sync per store. A second click while TMDB is still matching is refused. */
  private readonly running = new Set<string>();

  constructor(
    @InjectRepository(ProviderConnection) private readonly connections: Repository<ProviderConnection>,
    @InjectRepository(ProviderTitle) private readonly titles: Repository<ProviderTitle>,
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
    private readonly match: MatchService,
    private readonly tmdb: TmdbService,
  ) {}

  async list() {
    const connections = await this.connections.find();
    const counts = await this.countByConnection();
    return {
      providers: PROVIDERS.map((def) => this.publicConnection(def, connections.find((row) => row.providerId === def.id) || null, counts)),
    };
  }

  async detail(providerId: string) {
    const def = this.provider(providerId);
    const connection = await this.connections.findOne({ where: { providerId: def.id } });
    const counts = await this.countByConnection();
    const titles = connection
      ? await this.titles.find({ where: { connectionId: connection.id } })
      : [];
    titles.sort((a, b) => Number(Boolean(a.movieId || a.seriesId)) - Number(Boolean(b.movieId || b.seriesId))
      || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    return {
      ...this.publicConnection(def, connection, counts),
      titles: titles.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        year: row.year,
        libraryId: row.movieId || row.seriesId,
      })),
    };
  }

  async search(query: string, kind: string) {
    const q = query.trim();
    if (q.length < 2) return [];
    if (!this.tmdb.enabled()) throw new BadRequestException('Add a TMDB key under Metadata sources first.');
    const media = kind === 'tv' ? 'tv' : 'movie';
    const hits = media === 'tv' ? await this.tmdb.searchTv(q) : await this.tmdb.searchMovie(q);
    return hits.slice(0, 8).map((hit) => ({
      tmdbId: hit.id,
      kind: media,
      title: hit.title,
      year: hit.year,
      overview: hit.overview,
      posterUrl: hit.posterPath ? `https://image.tmdb.org/t/p/w185${hit.posterPath}` : null,
    }));
  }

  async connect(providerId: string, body: { accountLabel?: string; libraryText?: string; replace?: boolean }) {
    const def = this.provider(providerId);
    const accountLabel = (body.accountLabel || '').trim();
    if (!accountLabel || accountLabel.length > 80) {
      throw new BadRequestException('Enter the account you use at this store.');
    }
    this.tmdbRequired();
    let connection = await this.connections.findOne({ where: { providerId: def.id } });
    if (!connection) {
      connection = this.connections.create({
        providerId: def.id,
        accountLabel,
        connectedAt: new Date(),
        lastSyncAt: null,
        lastError: null,
      });
    } else {
      connection.accountLabel = accountLabel;
    }
    await this.connections.save(connection);
    const sync = await this.importText(connection, def, body.libraryText || '', Boolean(body.replace));
    return { provider: await this.detail(def.id), sync };
  }

  async sync(providerId: string, body: { libraryText?: string; replace?: boolean }) {
    const def = this.provider(providerId);
    const connection = await this.connected(def);
    this.tmdbRequired();
    const sync = await this.importText(connection, def, body.libraryText || '', Boolean(body.replace));
    if (!sync) throw new BadRequestException('Paste the titles to import, or add them from search.');
    return { provider: await this.detail(def.id), sync };
  }

  async addTmdb(providerId: string, tmdbId: number, kind: string) {
    const def = this.provider(providerId);
    const connection = await this.connected(def);
    this.tmdbRequired();
    const media = kind === 'tv' ? 'tv' : 'movie';
    const id = Math.floor(Number(tmdbId));
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('Pick a title from the search results.');
    if (this.running.has(def.id)) throw new ConflictException(`${def.name} is already syncing.`);
    this.running.add(def.id);
    try {
      const library = media === 'tv' ? await this.match.seriesByTmdb(id) : await this.match.movieByTmdb(id);
      const titleKey = importTitleKey({ title: library.title, year: library.year, kind: media });
      const byLibrary = await this.titles.findOne({
        where: media === 'tv'
          ? { connectionId: connection.id, seriesId: library.id }
          : { connectionId: connection.id, movieId: library.id },
      });
      const byKey = byLibrary || await this.titles.findOne({ where: { connectionId: connection.id, titleKey } });
      const row = byKey || this.titles.create({ connectionId: connection.id, providerId: def.id, titleKey });
      row.titleKey = byKey?.titleKey || titleKey;
      row.kind = media;
      row.title = library.title;
      row.year = library.year;
      row.tmdbId = id;
      row.movieId = media === 'movie' ? library.id : null;
      row.seriesId = media === 'tv' ? library.id : null;
      row.watchUrl = def.watchUrl(library.title, library.year);
      await this.titles.save(row);
      connection.lastSyncAt = new Date();
      connection.lastError = null;
      await this.connections.save(connection);
      return this.detail(def.id);
    } finally {
      this.running.delete(def.id);
    }
  }

  async removeTitle(providerId: string, titleId: string) {
    const def = this.provider(providerId);
    const connection = await this.connected(def);
    const row = await this.titles.findOne({ where: { id: titleId, connectionId: connection.id } });
    if (!row) throw new NotFoundException('That title is not in this store.');
    const movieId = row.movieId;
    const seriesId = row.seriesId;
    await this.titles.delete({ id: row.id });
    if (movieId) await this.dropOrphan('movie', movieId);
    if (seriesId) await this.dropOrphan('tv', seriesId);
    return this.detail(def.id);
  }

  async disconnect(providerId: string) {
    const def = this.provider(providerId);
    const connection = await this.connections.findOne({ where: { providerId: def.id } });
    if (!connection) return this.detail(def.id);
    const rows = await this.titles.find({ where: { connectionId: connection.id } });
    await this.titles.delete({ connectionId: connection.id });
    for (const row of rows) {
      if (row.movieId) await this.dropOrphan('movie', row.movieId);
      if (row.seriesId) await this.dropOrphan('tv', row.seriesId);
    }
    await this.connections.delete({ id: connection.id });
    this.logger.log(`Signed out of ${def.name}`);
    return this.detail(def.id);
  }

  private provider(id: string): IProviderDef {
    const def = providerById(id || '');
    if (!def) throw new NotFoundException('Unknown provider.');
    return def;
  }

  private tmdbRequired() {
    if (!this.tmdb.enabled()) {
      throw new BadRequestException('Add a TMDB key under Metadata sources first. Kage uses it to match titles.');
    }
  }

  private async connected(def: IProviderDef) {
    const connection = await this.connections.findOne({ where: { providerId: def.id } });
    if (!connection) throw new BadRequestException(`Sign in to ${def.name} first.`);
    return connection;
  }

  /** Null when there is nothing to import (sign-in with search-only). */
  private async importText(
    connection: ProviderConnection,
    def: IProviderDef,
    libraryText: string,
    replace: boolean,
  ): Promise<IProviderSyncResult | null> {
    const text = libraryText.trim();
    if (!text) return null;
    let parsed: IImportedTitle[];
    try {
      parsed = libraryTextParse(text);
    } catch (err) {
      if (err instanceof ImportParseError) throw new BadRequestException(err.message);
      throw err;
    }
    if (!parsed.length) throw new BadRequestException('No titles found in that list. Put one title on each line.');
    if (this.running.has(def.id)) throw new ConflictException(`${def.name} is already syncing.`);
    this.running.add(def.id);
    try {
      return await this.importRows(connection, def, parsed, replace);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Import failed';
      connection.lastError = message.slice(0, 300);
      await this.connections.save(connection);
      throw err instanceof BadRequestException || err instanceof ConflictException
        ? err
        : new BadRequestException(message);
    } finally {
      this.running.delete(def.id);
    }
  }

  private async importRows(
    connection: ProviderConnection,
    def: IProviderDef,
    parsed: IImportedTitle[],
    replace: boolean,
  ): Promise<IProviderSyncResult> {
    const existing = await this.titles.find({ where: { connectionId: connection.id } });
    const byKey = new Map(existing.map((row) => [row.titleKey, row]));
    const linkedMovie = new Set(existing.map((row) => row.movieId).filter((id): id is string => Boolean(id)));
    const linkedSeries = new Set(existing.map((row) => row.seriesId).filter((id): id is string => Boolean(id)));
    const droppedMovies: string[] = [];
    const droppedSeries: string[] = [];

    let added = 0;
    let already = 0;
    let unmatched = 0;
    // Match and create library rows before touching the saved list, so a TMDB failure leaves
    // the previous import in place.
    const planned: Array<{
      row: IImportedTitle;
      key: string;
      hit: (IResolvedHit & { libraryId: string }) | null;
      prev: ProviderTitle | null;
    }> = [];

    for (const row of parsed) {
      const key = importTitleKey(row);
      const prev = replace ? null : (byKey.get(key) || null);
      if (prev && (prev.movieId || prev.seriesId)) {
        already += 1;
        continue;
      }
      const hit = await this.resolve(row);
      if (!hit) {
        planned.push({ row, key, hit: null, prev });
        continue;
      }
      const library = hit.kind === 'tv'
        ? await this.match.seriesByTmdb(hit.tmdbId)
        : await this.match.movieByTmdb(hit.tmdbId);
      planned.push({ row, key, hit: { ...hit, libraryId: library.id }, prev });
    }

    if (replace) {
      for (const row of existing) {
        if (row.movieId) droppedMovies.push(row.movieId);
        if (row.seriesId) droppedSeries.push(row.seriesId);
      }
      await this.titles.delete({ connectionId: connection.id });
      linkedMovie.clear();
      linkedSeries.clear();
    }

    for (const item of planned) {
      if (!item.hit) {
        unmatched += 1;
        await this.saveTitle(connection, def, item.row, item.key, null, item.prev);
        continue;
      }
      const seen = item.hit.kind === 'tv' ? linkedSeries : linkedMovie;
      if (seen.has(item.hit.libraryId)) {
        already += 1;
        if (item.prev && !item.prev.movieId && !item.prev.seriesId) await this.titles.delete({ id: item.prev.id });
        continue;
      }
      seen.add(item.hit.libraryId);
      await this.saveTitle(connection, def, item.row, item.key, item.hit, item.prev);
      added += 1;
    }

    if (replace) {
      for (const id of droppedMovies) await this.dropOrphan('movie', id);
      for (const id of droppedSeries) await this.dropOrphan('tv', id);
    }

    connection.lastSyncAt = new Date();
    connection.lastError = null;
    await this.connections.save(connection);
    this.logger.log(`${def.name}: linked ${added}, already ${already}, unmatched ${unmatched}`);
    return { added, already, unmatched };
  }

  private async resolve(row: IImportedTitle): Promise<IResolvedHit | null> {
    const kinds: Array<'movie' | 'tv'> = row.kind ? [row.kind] : ['movie', 'tv'];
    for (const kind of kinds) {
      const search = (year?: number | null) => (
        kind === 'tv' ? this.tmdb.searchTv(row.title, year) : this.tmdb.searchMovie(row.title, year)
      );
      let hits = await search(row.year);
      let pick = importMatchPick(row, hits);
      // TMDB's year filter hides a neighbor year. Search again and apply the ±1 check locally.
      if (!pick && row.year) {
        hits = await search(null);
        pick = importMatchPick(row, hits);
      }
      if (pick) return { kind, tmdbId: pick.id, title: pick.title, year: pick.year };
    }
    return null;
  }

  private async saveTitle(
    connection: ProviderConnection,
    def: IProviderDef,
    row: IImportedTitle,
    titleKey: string,
    hit: (IResolvedHit & { libraryId: string }) | null,
    prev: ProviderTitle | null,
  ) {
    const saved = prev || this.titles.create({ connectionId: connection.id, providerId: def.id, titleKey });
    saved.titleKey = titleKey;
    saved.kind = hit?.kind || row.kind || 'movie';
    saved.title = hit?.title || row.title;
    saved.year = hit ? hit.year : row.year;
    saved.tmdbId = hit?.tmdbId || null;
    saved.movieId = hit?.kind === 'movie' ? hit.libraryId : null;
    saved.seriesId = hit?.kind === 'tv' ? hit.libraryId : null;
    saved.watchUrl = def.watchUrl(saved.title, saved.year);
    await this.titles.save(saved);
  }

  /**
   * A title that exists only because a store imported it goes away with that link. A folder scan's
   * movie (it has a file) or show (it has episodes) stays.
   */
  private async dropOrphan(kind: 'movie' | 'tv', libraryId: string) {
    if (kind === 'movie') {
      const links = await this.titles.count({ where: { movieId: libraryId } });
      if (links) return;
      const files = await this.files.count({ where: { movieId: libraryId } });
      if (files) return;
      await this.states.delete({ itemKind: ItemKind.MOVIE, itemId: libraryId });
      try {
        await this.movies.delete({ id: libraryId });
        this.artRemove('movies', libraryId);
      } catch (err) {
        this.logger.warn(`Left movie ${libraryId} in the library: ${err instanceof Error ? err.message : err}`);
      }
      return;
    }
    const links = await this.titles.count({ where: { seriesId: libraryId } });
    if (links) return;
    const episodes = await this.episodes.count({ where: { seriesId: libraryId } });
    if (episodes) return;
    try {
      await this.series.delete({ id: libraryId });
      this.artRemove('series', libraryId);
    } catch (err) {
      this.logger.warn(`Left show ${libraryId} in the library: ${err instanceof Error ? err.message : err}`);
    }
  }

  private artRemove(kind: 'movies' | 'series', id: string) {
    fs.rmSync(path.join(dataDirEnsure(), 'images', kind, id), { recursive: true, force: true });
  }

  private async countByConnection() {
    const rows: Array<{ connectionId: string; movies: number; series: number; unmatched: number }> = await this.titles.query(
      `SELECT connectionId,
              SUM(CASE WHEN movieId IS NOT NULL THEN 1 ELSE 0 END) AS movies,
              SUM(CASE WHEN seriesId IS NOT NULL THEN 1 ELSE 0 END) AS series,
              SUM(CASE WHEN movieId IS NULL AND seriesId IS NULL THEN 1 ELSE 0 END) AS unmatched
         FROM provider_titles GROUP BY connectionId`,
    );
    return new Map(rows.map((row) => [row.connectionId, {
      movies: Number(row.movies) || 0,
      series: Number(row.series) || 0,
      unmatched: Number(row.unmatched) || 0,
    }]));
  }

  private publicConnection(
    def: IProviderDef,
    connection: ProviderConnection | null,
    counts: Map<string, { movies: number; series: number; unmatched: number }>,
  ) {
    const count = connection ? counts.get(connection.id) : undefined;
    return {
      id: def.id,
      name: def.name,
      short: def.short,
      blurb: def.blurb,
      tint: def.tint,
      ink: def.ink,
      connected: Boolean(connection),
      accountLabel: connection?.accountLabel || null,
      connectedAt: connection ? new Date(connection.connectedAt).toISOString() : null,
      lastSyncAt: connection?.lastSyncAt ? new Date(connection.lastSyncAt).toISOString() : null,
      movieCount: count?.movies || 0,
      seriesCount: count?.series || 0,
      unmatchedCount: count?.unmatched || 0,
      lastError: connection?.lastError || null,
    };
  }
}
