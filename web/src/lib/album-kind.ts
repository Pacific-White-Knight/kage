import { AlbumKind } from '../types';

/** Display names for album types (detail header, "More by" cards, Edit metadata). */
export const ALBUM_KIND_LABELS: Record<AlbumKind, string> = {
  album: 'Album',
  single: 'Single',
  compilation: 'Compilation',
  soundtrack: 'Soundtrack',
};

export const albumKindLabel = (kind?: AlbumKind) => ALBUM_KIND_LABELS[kind || 'album'];
