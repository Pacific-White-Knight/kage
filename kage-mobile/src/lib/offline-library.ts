import type { IHistoryItem, IMovieCard, ISearchItem, ISeriesCard } from '@media-ninja/shared';

import type { IDlItem } from './downloads';
import { IOfflineIndex, titleKey } from './offline-store';
import { inProgress, nextUp } from './video';

/**
 * Offline browsing: what Home, Movies, TV, Search and "More like this" show while offline, built
 * from the offline store. Only titles with a finished download count (the design's `hasDl`).
 */

/** Episode counts from the stored seasons (the list card's counts may be older). */
const withCounts = (show: ISeriesCard): ISeriesCard => {
  const regular = (show.seasons || []).filter((season) => season.seasonNumber > 0);
  const episodes = regular.flatMap((season) => season.episodes);
  return {
    ...show,
    seasonCount: regular.length || show.seasonCount,
    episodeCount: episodes.length,
    unwatchedCount: episodes.filter((episode) => !episode.playback.watched).length,
  };
};

/** Downloaded movies and shows, most recently downloaded first. */
export const downloadedTitles = (data: IOfflineIndex, items: Record<string, IDlItem>) => {
  const done = new Set(Object.values(items).filter((item) => item.done).map((item) => titleKey(item.file.titleKind, item.file.titleId)));
  const titles = Object.entries(data.titles)
    .filter(([key]) => done.has(key))
    .map(([, title]) => title)
    .sort((a, b) => b.savedAt - a.savedAt);
  return {
    movies: titles.flatMap((title) => (title.movie ? [title.movie] : [])),
    shows: titles.flatMap((title) => (title.show ? [withCounts(title.show)] : [])),
  };
};

/** The finished download of a movie (the first one, if more than one version is). */
export const movieLocalFile = (movie: IMovieCard, items: Record<string, IDlItem>) =>
  (movie.files || []).find((file) => items[file.id]?.done)?.id ?? null;

/** Continue watching from downloads: started movies, and shows whose next episode is on the device. */
export const offlineContinue = (movies: IMovieCard[], shows: ISeriesCard[], items: Record<string, IDlItem>): IHistoryItem[] => {
  const rows: IHistoryItem[] = [];
  for (const movie of movies) {
    const fileId = movieLocalFile(movie, items);
    if (!fileId || movie.watched || !inProgress(movie.playback)) continue;
    rows.push({
      id: `offline:m:${movie.id}`,
      itemKind: 'movie',
      itemId: movie.id,
      title: movie.title,
      subtitle: '',
      posterUrl: movie.posterUrl,
      backdropUrl: movie.backdropUrl,
      fileId,
      playback: movie.playback!,
      quality: movie.quality,
      hdr: movie.hdr,
      year: movie.year,
      rating: movie.rating,
      runtime: movie.runtime,
      overview: movie.overview,
    });
  }
  for (const show of shows) {
    const next = nextUp(show.seasons);
    if (!next) continue;
    const fileId = next.episode.files.find((file) => items[file.id]?.done)?.id;
    const started = (show.seasons || []).some((season) => season.episodes.some((episode) => episode.playback.watched));
    if (!fileId || next.episode.playback.watched || !(inProgress(next.episode.playback) || started)) continue;
    rows.push({
      id: `offline:s:${show.id}`,
      itemKind: 'episode',
      itemId: next.episode.id,
      title: show.title,
      subtitle: '',
      posterUrl: show.posterUrl,
      backdropUrl: show.backdropUrl,
      stillUrl: next.episode.stillUrl,
      fileId,
      seriesId: show.id,
      playback: next.episode.playback,
      year: show.year,
      rating: show.rating,
      seasonNumber: next.season.seasonNumber,
      episodeNumber: next.episode.episodeNumber,
      episodeTitle: next.episode.title,
    });
  }
  const at = (item: IHistoryItem) => new Date(item.playback.updatedAt || 0).getTime() || 0;
  return rows.sort((a, b) => at(b) - at(a));
};

/** Titles sharing the most genres with `self`. */
export const similarAmong = <T extends { id: string; genres?: string[] }>(self: T, all: T[], limit = 12): T[] => {
  const mine = new Set(self.genres || []);
  if (!mine.size) return [];
  return all
    .filter((row) => row.id !== self.id)
    .map((row) => ({ row, n: (row.genres || []).filter((genre) => mine.has(genre)).length }))
    .filter((hit) => hit.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((hit) => hit.row);
};

type Title = IMovieCard | ISeriesCard;

const peopleOf = (title: Title) => [...(title.directors || []), ...(title.creators || []), ...(title.cast || []).map((person) => person.name)];

/** The design's offline search: titles by title, genre, director / creator or cast; people from the cast. */
export const offlineSearch = (query: string, movies: IMovieCard[], shows: ISeriesCard[]) => {
  const q = query.trim().toLowerCase();
  if (!q) return { movies: [], shows: [], people: [] as ISearchItem[] };
  const hit = (text: string | null | undefined) => Boolean(text && text.toLowerCase().includes(q));
  const match = (title: Title) => hit(title.title) || (title.genres || []).some(hit) || peopleOf(title).some(hit);
  const people: ISearchItem[] = [];
  for (const title of [...movies, ...shows]) {
    (title.cast || []).forEach((person, index) => {
      if (!hit(person.name)) return;
      people.push({
        id: `${title.id}:${index}`,
        kind: 'person',
        title: person.name,
        meta: [person.role, title.title].filter(Boolean).join(' · '),
        imageUrl: person.photoUrl ?? null,
        href: '',
      });
    });
  }
  return { movies: movies.filter(match), shows: shows.filter(match), people };
};

/** Downloaded titles with someone in them (a People result, offline). */
export const offlinePerson = (name: string, movies: IMovieCard[], shows: ISeriesCard[]) => {
  const key = name.toLowerCase();
  const has = (title: Title) => peopleOf(title).some((person) => person.toLowerCase() === key);
  return { movies: movies.filter(has), shows: shows.filter(has) };
};

/** Genre -> number of downloaded titles. */
export const offlineGenres = (movies: IMovieCard[], shows: ISeriesCard[]) => {
  const counts = new Map<string, number>();
  for (const title of [...movies, ...shows]) {
    for (const genre of title.genres || []) counts.set(genre, (counts.get(genre) || 0) + 1);
  }
  return counts;
};
