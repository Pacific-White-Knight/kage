import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { parseFile } from 'music-metadata';
import sharp from 'sharp';
import { In, Repository } from 'typeorm';
import { ItemKind } from '../common/enums';
import { dataDirEnsure } from '../config/data-dir';
import { AudioCollection, AudioPart, LibraryRoot, MediaFile, PlaybackState } from '../entities';
import { imageTint } from '../music/cover-art';
import { collectionNameParse, partNameParse, partsOrder } from './audio-names';
import { openLibraryCover } from './open-library';

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
/** A book Open Library had no cover for is asked again after this long. */
const LOOKUP_RETRY_DAYS = 30;

/** images/audio/<id>/cover.jpg */
export const audioCoverRelative = (collectionId: string) => `audio/${collectionId}/cover.jpg`;

/** Writes a cover (any image format sharp reads) as a JPEG of at most 1000px; returns its tint. */
export const audioCoverWrite = async (collectionId: string, input: Buffer | string): Promise<string> => {
  const jpeg = await sharp(input).rotate().resize(1000, 1000, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 }).toBuffer();
  const dest = path.join(dataDirEnsure(), 'images', audioCoverRelative(collectionId));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, jpeg);
  fs.renameSync(tmp, dest);
  return imageTint(jpeg);
};

/**
 * Builds an Audio library's collections and parts from its scanned files (media_files): every
 * folder holding audio files is a collection, named and ordered from folder and file names (see
 * audio-names). Runs after each scan of the folder; only covers touch the disk or the network.
 */
@Injectable()
export class AudioIndexService {
  private readonly logger = new Logger(AudioIndexService.name);

  constructor(
    @InjectRepository(AudioCollection) private readonly collections: Repository<AudioCollection>,
    @InjectRepository(AudioPart) private readonly parts: Repository<AudioPart>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
  ) {}

  async rootIndex(root: LibraryRoot, onProgress?: (done: number, total: number, label: string) => void): Promise<void> {
    const files = await this.files.find({
      where: { libraryRootId: root.id },
      select: ['id', 'path', 'duration', 'audioPartId', 'damageError'],
    });
    const byFolder = new Map<string, MediaFile[]>();
    for (const file of files) {
      if (file.damageError) continue;
      const folder = path.dirname(file.path);
      const list = byFolder.get(folder) || [];
      list.push(file);
      byFolder.set(folder, list);
    }

    const existing = await this.collections.find({ where: { libraryRootId: root.id } });
    const byPath = new Map(existing.map((row) => [row.folder.toLowerCase(), row]));
    const keep = new Set<string>();
    let done = 0;
    for (const [folder, folderFiles] of byFolder) {
      done += 1;
      onProgress?.(done, byFolder.size, path.basename(folder));
      const collection = await this.collectionSync(root, folder, folderFiles, byPath.get(folder.toLowerCase()));
      keep.add(collection.id);
      try {
        await this.coverEnsure(root, collection, folderFiles);
      } catch (err) {
        this.logger.warn(`Cover for ${folder}: ${err instanceof Error ? err.message : err}`);
      }
    }
    const gone = existing.filter((row) => !keep.has(row.id));
    if (gone.length) await this.collectionsRemove(gone.map((row) => row.id));
    this.logger.log(`${root.path}: ${byFolder.size} collection(s), ${files.length} file(s)`);
  }

  /** Collections and parts of files that are gone (after a folder is removed from the library). */
  async orphansRemove(): Promise<void> {
    const emptyParts: Array<{ id: string }> = await this.parts.query(
      `SELECT p.id FROM audio_parts p WHERE NOT EXISTS (SELECT 1 FROM media_files f WHERE f.audioPartId = p.id)`,
    );
    await this.partsRemove(emptyParts.map((row) => row.id));
    const emptyCollections: Array<{ id: string }> = await this.collections.query(
      `SELECT c.id FROM audio_collections c WHERE NOT EXISTS (SELECT 1 FROM audio_parts p WHERE p.collectionId = c.id)`,
    );
    await this.collectionsRemove(emptyCollections.map((row) => row.id));
  }

  private async collectionSync(root: LibraryRoot, folder: string, folderFiles: MediaFile[], current?: AudioCollection) {
    const folderName = path.basename(folder);
    const name = collectionNameParse(folderName);
    const relativeParent = path.relative(root.path, path.dirname(folder));
    const groupTitle = relativeParent && !relativeParent.startsWith('..')
      ? relativeParent.split(path.sep).map((part) => part.replace(/_/g, ' ').trim()).join(' › ')
      : null;

    const collection = current || this.collections.create({ libraryRootId: root.id, folder });
    collection.title = name.title;
    collection.author = name.author;
    collection.year = name.year;
    collection.groupTitle = groupTitle;

    const entries = folderFiles.map((file) => {
      const baseName = path.basename(file.path, path.extname(file.path));
      return { file, baseName, parsed: partNameParse(baseName, [folderName, name.title]) };
    });
    const ordered = partsOrder(entries, name.title);
    collection.partCount = ordered.length;
    collection.duration = ordered.reduce((sum, entry) => sum + (entry.file.duration || 0), 0);
    await this.collections.save(collection);

    // A part keeps its id (and everyone's progress) as long as its file is there.
    const partIds = [...new Set(folderFiles.map((file) => file.audioPartId).filter((id): id is string => Boolean(id)))];
    const currentParts = partIds.length ? await this.parts.find({ where: { id: In(partIds) } }) : [];
    const partById = new Map(currentParts.map((part) => [part.id, part]));
    const used = new Set<string>();
    for (const [index, entry] of ordered.entries()) {
      let part = entry.file.audioPartId ? partById.get(entry.file.audioPartId) : undefined;
      if (part && (used.has(part.id) || part.collectionId !== collection.id)) part = undefined;
      if (!part) part = this.parts.create({ collectionId: collection.id });
      part.collectionId = collection.id;
      part.title = entry.title;
      part.sortIndex = index;
      part.airDate = entry.parsed.airDate;
      part.episodeNumber = entry.parsed.episodeNumber;
      part.duration = entry.file.duration;
      await this.parts.save(part);
      used.add(part.id);
      if (entry.file.audioPartId !== part.id) {
        await this.files.update({ id: entry.file.id }, { audioPartId: part.id });
        entry.file.audioPartId = part.id;
      }
    }
    // Parts of this collection whose files are gone.
    const stale: Array<{ id: string }> = await this.parts.query(
      `SELECT p.id FROM audio_parts p WHERE p.collectionId = ? AND NOT EXISTS (SELECT 1 FROM media_files f WHERE f.audioPartId = p.id)`,
      [collection.id],
    );
    await this.partsRemove(stale.map((row) => row.id));
    return collection;
  }

  /** Looks for a cover again (after "Reset cover"): folder, embedded, then Open Library if on. */
  async coverRefresh(collectionId: string): Promise<void> {
    const collection = await this.collections.findOne({ where: { id: collectionId }, relations: ['libraryRoot'] });
    if (!collection) return;
    const parts = await this.parts.find({ where: { collectionId }, select: ['id'] });
    const files = parts.length
      ? await this.files.find({ where: { audioPartId: In(parts.map((part) => part.id)) }, select: ['id', 'path'] })
      : [];
    collection.coverLookupAt = null;
    await this.coverEnsure(collection.libraryRoot, collection, files);
  }

  /** Folder image, else a picture embedded in the first part, else Open Library (if on). */
  private async coverEnsure(root: LibraryRoot, collection: AudioCollection, folderFiles: MediaFile[]) {
    const dest = path.join(dataDirEnsure(), 'images', audioCoverRelative(collection.id));
    if (collection.coverPath && fs.existsSync(dest)) {
      // Found by an Open Library lookup or uploaded: kept. A folder or embedded cover is kept too
      // (a new folder image shows up after "Reset cover").
      return;
    }
    collection.coverPath = null;
    collection.coverColor = null;
    collection.coverSource = null;

    const folderImage = this.folderImagePick(collection.folder);
    if (folderImage) {
      try {
        collection.coverColor = await audioCoverWrite(collection.id, folderImage);
        collection.coverPath = audioCoverRelative(collection.id);
        collection.coverSource = 'folder';
        await this.collections.save(collection);
        return;
      } catch {
        /* unreadable image: try the others */
      }
    }

    const sorted = [...folderFiles].sort((a, b) => a.path.localeCompare(b.path));
    for (const file of sorted.slice(0, 3)) {
      try {
        const meta = await parseFile(file.path, { duration: false, skipCovers: false });
        const picture = meta.common.picture?.[0]?.data;
        if (picture && picture.length > 1000) {
          collection.coverColor = await audioCoverWrite(collection.id, Buffer.from(picture));
          collection.coverPath = audioCoverRelative(collection.id);
          collection.coverSource = 'embedded';
          await this.collections.save(collection);
          return;
        }
      } catch {
        /* no tags / unreadable */
      }
    }

    if (!root.lookupCovers) {
      await this.collections.save(collection);
      return;
    }
    const lastLookup = collection.coverLookupAt ? new Date(collection.coverLookupAt).getTime() : 0;
    if (lastLookup && Date.now() - lastLookup < LOOKUP_RETRY_DAYS * 864e5) {
      await this.collections.save(collection);
      return;
    }
    const found = await openLibraryCover(collection.title, collection.author);
    if (found) {
      collection.coverColor = await audioCoverWrite(collection.id, found);
      collection.coverPath = audioCoverRelative(collection.id);
      collection.coverSource = 'openlibrary';
      collection.coverLookupAt = null;
      this.logger.log(`Open Library cover for "${collection.title}"`);
    } else {
      collection.coverLookupAt = new Date();
      this.logger.log(`Open Library: no cover for "${collection.title}"`);
    }
    await this.collections.save(collection);
  }

  /** folder.jpg / cover.jpg / front.jpg / *Large.jpg, else the largest image in the folder. */
  private folderImagePick(folder: string): string | null {
    let names: string[] = [];
    try {
      names = fs.readdirSync(folder).filter((name) => IMAGE_EXT.has(path.extname(name).toLowerCase()));
    } catch {
      return null;
    }
    if (!names.length) return null;
    const rank = (name: string) => {
      const base = path.basename(name, path.extname(name)).toLowerCase();
      if (base === 'cover' || base === 'folder' || base === 'front') return 0;
      if (/large/.test(base)) return 1;
      if (/small|thumb/.test(base)) return 3;
      return 2;
    };
    const sized = names.map((name) => {
      let size = 0;
      try { size = fs.statSync(path.join(folder, name)).size; } catch { /* ignore */ }
      return { name, size, rank: rank(name) };
    });
    sized.sort((a, b) => a.rank - b.rank || b.size - a.size);
    return path.join(folder, sized[0].name);
  }

  private async partsRemove(ids: string[]) {
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      await this.states.delete({ itemKind: ItemKind.AUDIO, itemId: In(chunk) });
      await this.files.update({ audioPartId: In(chunk) }, { audioPartId: null });
      await this.parts.delete({ id: In(chunk) });
    }
  }

  private async collectionsRemove(ids: string[]) {
    for (const id of ids) {
      const parts = await this.parts.find({ where: { collectionId: id }, select: ['id'] });
      await this.partsRemove(parts.map((part) => part.id));
      await this.collections.delete({ id });
      fs.rmSync(path.join(dataDirEnsure(), 'images', 'audio', id), { recursive: true, force: true });
    }
  }
}
