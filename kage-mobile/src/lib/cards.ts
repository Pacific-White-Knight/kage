import type { IMovieCard, IMovieCollectionItem, ISeriesCard } from '@media-ninja/shared';
import { router } from 'expo-router';

import type { IPosterCard } from '@/components/PosterCard';

import { hoursMinutes, inProgress, ratioOf, seasonsText } from './video';

export const movieOpen = (id: string) => router.push({ pathname: '/movie/[id]', params: { id } });
export const showOpen = (id: string) => router.push({ pathname: '/show/[id]', params: { id } });

/**
 * Movie poster card: "2024 · 2h 46m", or "2016 · Same director" in "More like this" (why it was
 * picked); ✓ when watched, a bar when started.
 */
export const movieCard = (movie: IMovieCard): IPosterCard => {
  const watched = Boolean(movie.watched || movie.playback?.watched);
  const second = movie.reason || (movie.runtime ? hoursMinutes(movie.runtime) : '');
  return {
    key: `m:${movie.id}`,
    title: movie.title,
    sub: [movie.year ? String(movie.year) : '', second].filter(Boolean).join(' · '),
    url: movie.posterUrl,
    watched,
    progress: !watched && inProgress(movie.playback) ? ratioOf(movie.playback) : 0,
    onPress: () => movieOpen(movie.id),
  };
};

/** Show poster card: "3 seasons · 2019", the unwatched-episode badge, ✓ when all seen. */
export const showCard = (show: ISeriesCard): IPosterCard => {
  const episodes = show.episodeCount || 0;
  const unwatched = show.unwatchedCount || 0;
  return {
    key: `s:${show.id}`,
    title: show.title,
    sub: [show.seasonCount ? seasonsText(show.seasonCount) : '', show.year ? String(show.year) : ''].filter(Boolean).join(' · '),
    url: show.posterUrl,
    watched: episodes > 0 && unwatched === 0,
    badge: unwatched,
    onPress: () => showOpen(show.id),
  };
};

/** A movie that isn't in the library: its page filled from TMDB. */
export const tmdbMovieOpen = (tmdbId: number) => router.push({ pathname: '/movie/tmdb/[tmdbId]', params: { tmdbId: String(tmdbId) } });

/**
 * A film of the movie's collection: this movie gets the "Viewing" outline and doesn't open; a film
 * that isn't in the library is greyed out ("2026 · Not in library") and opens its TMDB page.
 */
export const collectionCard = (item: IMovieCollectionItem): IPosterCard => {
  const year = item.year ? String(item.year) : '';
  const { id, tmdbId } = item;
  let onPress: (() => void) | undefined;
  if (item.owned && !item.current && id) onPress = () => movieOpen(id);
  else if (!item.owned && tmdbId) onPress = () => tmdbMovieOpen(tmdbId);
  return {
    key: id ? `m:${id}` : `tmdb:${item.tmdbId}`,
    title: item.title,
    sub: item.owned ? year : [year, 'Not in library'].filter(Boolean).join(' · '),
    url: item.posterUrl,
    watched: item.watched,
    progress: item.watched ? 0 : item.progress,
    current: item.current,
    missing: !item.owned,
    onPress,
  };
};
