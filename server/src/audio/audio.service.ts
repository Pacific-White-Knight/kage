import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { In, Repository } from 'typeorm';
import { ItemKind } from '../common/enums';
import { dataDirEnsure } from '../config/data-dir';
import { AudioCollection, AudioPart, PlaybackState } from '../entities';
import { AudioIndexService, audioCoverRelative, audioCoverWrite } from './audio-index.service';

/** Under this many seconds in, a part counts as not started (no "resume at 0:03"). */
const STARTED_SECONDS = 5;

interface IPartState {
  positionSeconds: number;
  watched: boolean;
  updatedAt: Date;
}

type PartRow = Pick<AudioPart, 'id' | 'collectionId' | 'sortIndex' | 'duration'>;

/** Where to pick a collection up, and how far along it is, for one profile. */
const progressOf = (parts: PartRow[], states: Map<string, IPartState>) => {
  const ordered = [...parts].sort((a, b) => a.sortIndex - b.sortIndex);
  let playedCount = 0;
  let remaining = 0;
  let lastPlayedAt = 0;
  let inProgress: { part: PartRow; at: number } | null = null;
  let lastFinished: { index: number; at: number } | null = null;
  ordered.forEach((part, index) => {
    const state = states.get(part.id);
    const duration = part.duration || 0;
    const at = state ? new Date(state.updatedAt).getTime() : 0;
    if (state) lastPlayedAt = Math.max(lastPlayedAt, at);
    if (state?.watched) {
      playedCount += 1;
      if (!lastFinished || at > lastFinished.at) lastFinished = { index, at };
      return;
    }
    const position = state && state.positionSeconds >= STARTED_SECONDS ? state.positionSeconds : 0;
    remaining += Math.max(0, duration - position);
    if (position && (!inProgress || at > inProgress.at)) inProgress = { part, at };
  });
  let resume: { partId: string; position: number } | null = null;
  const current = inProgress as { part: PartRow; at: number } | null;
  if (current && (!lastFinished || current.at >= (lastFinished as { at: number }).at)) {
    resume = { partId: current.part.id, position: states.get(current.part.id)?.positionSeconds || 0 };
  } else {
    // The first unplayed part after the one finished last, else the first unplayed one.
    const from = lastFinished ? (lastFinished as { index: number }).index + 1 : 0;
    const next = ordered.slice(from).find((part) => !states.get(part.id)?.watched)
      || ordered.find((part) => !states.get(part.id)?.watched);
    if (next) resume = { partId: next.id, position: Math.max(0, states.get(next.id)?.positionSeconds || 0) };
  }
  return {
    playedCount,
    remaining: Math.round(remaining),
    lastPlayedAt: lastPlayedAt ? new Date(lastPlayedAt).toISOString() : null,
    resume,
    started: lastPlayedAt > 0,
    finished: ordered.length > 0 && playedCount === ordered.length,
  };
};

@Injectable()
export class AudioService {
  constructor(
    @InjectRepository(AudioCollection) private readonly collections: Repository<AudioCollection>,
    @InjectRepository(AudioPart) private readonly parts: Repository<AudioPart>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
    private readonly index: AudioIndexService,
  ) {}

  /** Every collection with this profile's progress, and the ones to continue (latest first). */
  async list(userId: string) {
    const collections = await this.collections.find({ order: { title: 'ASC' } });
    const parts = await this.parts.find({ select: ['id', 'collectionId', 'sortIndex', 'duration'] });
    const states = await this.stateMap(userId);
    const partsBy = new Map<string, PartRow[]>();
    for (const part of parts) {
      const list = partsBy.get(part.collectionId) || [];
      list.push(part);
      partsBy.set(part.collectionId, list);
    }
    const cards = collections.map((collection) => this.card(collection, progressOf(partsBy.get(collection.id) || [], states)));
    const continueIds = cards
      .filter((card) => card.progress.started && !card.progress.finished)
      .sort((a, b) => String(b.progress.lastPlayedAt).localeCompare(String(a.progress.lastPlayedAt)))
      .map((card) => card.id);
    return { collections: cards, continueIds };
  }

  async get(id: string, userId: string) {
    const collection = await this.collections.findOne({ where: { id }, relations: ['libraryRoot'] });
    if (!collection) throw new NotFoundException('Not found');
    const parts = await this.parts.find({ where: { collectionId: id }, order: { sortIndex: 'ASC' } });
    const states = await this.stateMap(userId, parts.map((part) => part.id));
    // File sizes, for the phone app's download progress.
    const sizes = new Map<string, number>();
    if (parts.length) {
      const rows: Array<{ audioPartId: string; size: number }> = await this.parts.query(
        `SELECT audioPartId, size FROM media_files WHERE audioPartId IN (${parts.map(() => '?').join(',')})`,
        parts.map((part) => part.id),
      );
      for (const row of rows) sizes.set(row.audioPartId, Number(row.size) || 0);
    }
    return {
      ...this.card(collection, progressOf(parts, states)),
      coverSource: collection.coverSource,
      lookupCovers: Boolean(collection.libraryRoot?.lookupCovers),
      folder: collection.folder,
      parts: parts.map((part) => {
        const state = states.get(part.id);
        return {
          id: part.id,
          title: part.title,
          index: part.sortIndex,
          airDate: part.airDate,
          episodeNumber: part.episodeNumber,
          duration: part.duration,
          size: sizes.get(part.id) ?? null,
          playback: state
            ? { positionSeconds: state.positionSeconds, watched: state.watched, updatedAt: new Date(state.updatedAt).toISOString() }
            : null,
        };
      }),
    };
  }

  /** Marks every part played (or clears them all). */
  async playedSet(id: string, userId: string, played: boolean) {
    const parts = await this.parts.find({ where: { collectionId: id }, select: ['id', 'duration'] });
    if (!parts.length) throw new NotFoundException('Not found');
    const ids = parts.map((part) => part.id);
    if (!played) {
      for (let i = 0; i < ids.length; i += 400) {
        await this.states.delete({ userId, itemKind: ItemKind.AUDIO, itemId: In(ids.slice(i, i + 400)) });
      }
      return { ok: true };
    }
    const existing = await this.states.find({ where: { userId, itemKind: ItemKind.AUDIO, itemId: In(ids) } });
    const byId = new Map(existing.map((row) => [row.itemId, row]));
    const now = new Date();
    const rows = parts.map((part) => {
      const row = byId.get(part.id) || this.states.create({ userId, itemKind: ItemKind.AUDIO, itemId: part.id });
      row.positionSeconds = 0;
      row.durationSeconds = part.duration || 0;
      row.watched = true;
      row.updatedAt = now;
      return row;
    });
    await this.states.save(rows, { chunk: 200 });
    return { ok: true };
  }

  async coverUpload(id: string, file?: { buffer: Buffer; mimetype?: string }) {
    if (!file?.buffer?.length) throw new BadRequestException('Image file is required');
    if (file.mimetype && !file.mimetype.startsWith('image/')) throw new BadRequestException('File must be an image');
    const collection = await this.collections.findOne({ where: { id } });
    if (!collection) throw new NotFoundException('Not found');
    try {
      collection.coverColor = await audioCoverWrite(id, file.buffer);
    } catch {
      throw new BadRequestException('That image could not be read');
    }
    collection.coverPath = audioCoverRelative(id);
    collection.coverSource = 'upload';
    await this.collections.save(collection);
    return { ok: true, coverUrl: this.imageUrl(collection.coverPath) };
  }

  /** Drops the current cover and looks again: folder image, embedded picture, Open Library. */
  async coverReset(id: string) {
    const collection = await this.collections.findOne({ where: { id } });
    if (!collection) throw new NotFoundException('Not found');
    fs.rmSync(path.join(dataDirEnsure(), 'images', audioCoverRelative(id)), { force: true });
    collection.coverPath = null;
    collection.coverColor = null;
    collection.coverSource = null;
    collection.coverLookupAt = null;
    await this.collections.save(collection);
    await this.index.coverRefresh(id);
    const fresh = await this.collections.findOne({ where: { id } });
    return { ok: true, coverUrl: this.imageUrl(fresh?.coverPath), coverSource: fresh?.coverSource ?? null };
  }

  private async stateMap(userId: string, partIds?: string[]) {
    const rows = partIds
      ? (partIds.length ? await this.states.find({ where: { userId, itemKind: ItemKind.AUDIO, itemId: In(partIds) } }) : [])
      : await this.states.find({ where: { userId, itemKind: ItemKind.AUDIO } });
    return new Map<string, IPartState>(rows.map((row) => [row.itemId, row]));
  }

  private card(collection: AudioCollection, progress: ReturnType<typeof progressOf>) {
    return {
      id: collection.id,
      libraryRootId: collection.libraryRootId,
      title: collection.title,
      author: collection.author,
      year: collection.year,
      groupTitle: collection.groupTitle,
      coverUrl: this.imageUrl(collection.coverPath),
      coverColor: collection.coverColor || null,
      partCount: collection.partCount,
      duration: Math.round(collection.duration || 0),
      createdAt: new Date(collection.createdAt).toISOString(),
      progress,
    };
  }

  private imageUrl(relative: string | null | undefined): string | null {
    if (!relative) return null;
    try {
      const stamp = Math.floor(fs.statSync(path.join(dataDirEnsure(), 'images', relative)).mtimeMs);
      return `/api/images/${relative}?v=${stamp}`;
    } catch {
      return null;
    }
  }
}
