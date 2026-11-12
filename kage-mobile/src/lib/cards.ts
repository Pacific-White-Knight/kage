import type { IMovieCard, ISeriesCard } from '@media-ninja/shared';
import { router } from 'expo-router';

import type { IPosterCard } from '@/components/PosterCard';

import { hoursMinutes, inProgress, ratioOf, seasonsText } from './video';

export const movieOpen = (id: string) => router.push({ pathname: '/movie/[id]', params: { id } });
export const showOpen = (id: string) => router.push({ pathname: '/show/[id]', params: { id } });

/** Movie poster card: "2024 · 2h 46m", ✓ when watched, a bar when started. */
export const movieCard = (movie: IMovieCard): IPosterCard => {
  const watched = Boolean(movie.watched || movie.playback?.watched);
  return {
    key: `m:${movie.id}`,
    title: movie.title,
    sub: [movie.year ? String(movie.year) : '', movie.runtime ? hoursMinutes(movie.runtime) : ''].filter(Boolean).join(' · '),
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
