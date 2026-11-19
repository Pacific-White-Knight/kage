import type { IMovieCard, ISeriesCard } from '@media-ninja/shared';

import type { IDlItem, IEnqueue } from './downloads';
import { IOfflineIndex, titleKey } from './offline-store';

/**
 * The design's download states (KageMobile.dc.html `dlBtn` and the Downloads screen rows), from
 * the downloads list. A button covers a set of files: a movie's, an episode's, a season's or a show's.
 */
export interface IDlButtonState {
  none: boolean;
  busy: boolean;
  fail: boolean;
  done: boolean;
  /** "34%", or "II" when everything left is paused. */
  pct: string;
  pctColor: string;
  /** The download row's text in a season's ⋯ menu. */
  label: string;
  color: string;
  /** Files of the set not finished yet. */
  pend: string[];
  /** Files of the set that are downloaded or downloading. */
  present: string[];
}

const ACCENT = '#E8BC5A';

export const dlButtonState = (keys: string[], items: Record<string, IDlItem>, activeId: string | null): IDlButtonState => {
  const present = keys.filter((key) => items[key]);
  const pend = present.filter((key) => !items[key].done);
  const fail = pend.some((key) => items[key].state === 'failed');
  const busy = pend.length > 0 && !fail;
  const done = keys.length > 0 && present.length === keys.length && !pend.length;
  const size = present.reduce((sum, key) => sum + items[key].size, 0);
  const got = present.reduce((sum, key) => sum + items[key].bytes, 0);
  const paused = pend.length > 0 && pend.every((key) => items[key].state === 'paused');
  const pct = paused ? 'II' : `${Math.round(size ? (got / size) * 100 : 0)}%`;
  return {
    none: !busy && !fail && !done,
    busy,
    fail,
    done,
    pct,
    pctColor: activeId && pend.includes(activeId) ? ACCENT : '#85837D',
    label: done ? 'Downloaded' : fail ? 'Download failed · Retry' : busy ? `Downloading · ${pct}` : 'Download season',
    color: done ? '#A8A6A0' : fail ? '#FF6369' : ACCENT,
    pend,
    present,
  };
};

/** A movie, or one season of a show: one row on the Downloads screen. */
export interface IDlGroup {
  key: string;
  titleKind: 'movie' | 'show';
  titleId: string;
  seasonNumber: number | null;
  /** "Severance · Season 2" or "Dune: Part Two". */
  title: string;
  posterUrl: string | null;
  items: IDlItem[];
}

/** Groups in the order they were first downloaded; episodes in order inside a season. */
export const dlGroups = (items: Record<string, IDlItem>, data: IOfflineIndex): IDlGroup[] => {
  const groups = new Map<string, IDlGroup>();
  const ordered = Object.values(items).sort((a, b) => a.file.addedAt - b.file.addedAt
    || (a.file.seasonNumber ?? 0) - (b.file.seasonNumber ?? 0) || (a.file.episodeNumber ?? 0) - (b.file.episodeNumber ?? 0));
  for (const item of ordered) {
    const { file } = item;
    const season = file.itemKind === 'episode' ? file.seasonNumber ?? 0 : null;
    const key = `${file.titleKind}:${file.titleId}:${season ?? ''}`;
    let group = groups.get(key);
    if (!group) {
      const title = data.titles[titleKey(file.titleKind, file.titleId)];
      const detail = title?.movie || title?.show;
      const name = detail?.title || file.label;
      group = {
        key,
        titleKind: file.titleKind,
        titleId: file.titleId,
        seasonNumber: season,
        title: season != null ? `${name} · ${season === 0 ? 'Specials' : `Season ${season}`}` : name,
        posterUrl: detail?.posterUrl ?? null,
        items: [],
      };
      groups.set(key, group);
    }
    group.items.push(item);
  }
  for (const group of groups.values()) {
    group.items.sort((a, b) => (a.file.episodeNumber ?? 0) - (b.file.episodeNumber ?? 0));
  }
  return [...groups.values()];
};

export const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

/** Size of each file a title's detail lists, by file id (for the confirm sheet's totals). */
export const fileSizes = (request: IEnqueue): Record<string, number> => {
  const sizes: Record<string, number> = {};
  if (request.kind === 'movie') {
    for (const file of (request.detail as IMovieCard).files || []) sizes[file.id] = file.size || 0;
  } else {
    for (const season of (request.detail as ISeriesCard).seasons || []) {
      for (const episode of season.episodes) for (const file of episode.files) sizes[file.id] = file.size || 0;
    }
  }
  return sizes;
};
