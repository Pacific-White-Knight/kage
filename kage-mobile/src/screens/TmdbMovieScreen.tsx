import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import {
  ActionButton, CastRow, CollectionRow, DETAIL_STACK_WIDTH, DetailChrome, DetailHero, detailStyles, DetailTitle, GenreChips, ScoreRow,
  SimilarRow, Synopsis,
} from '@/components/detail';
import { tmdbCard } from '@/lib/cards';
import { TrailerGlyph } from '@/components/icons';
import { LoadState } from '@/components/ui';
import { useOffline } from '@/lib/connectivity';
import { useApi } from '@/lib/session';
import { trailerOpen } from '@/lib/trailer';
import { hoursMinutes } from '@/lib/video';
import { colors, fonts } from '@/theme';

/**
 * A movie that isn't in the library (from a collection row or a person), filled from TMDB: the
 * movie page's header, synopsis and cast, with nothing to play; its collection, and TMDB's "More
 * like this" (none of the library's titles). One that is in the library opens its real page.
 */
export const TmdbMovieScreen = () => {
  const { tmdbId } = useLocalSearchParams<{ tmdbId: string }>();
  const api = useApi();
  const offline = useOffline();
  const { width } = useWindowDimensions();
  const { data, error, refetch } = useQuery({
    queryKey: ['tmdb-movie', tmdbId],
    queryFn: () => api.tmdbMovie(Number(tmdbId)),
    enabled: !offline && Number(tmdbId) > 0,
  });
  const libraryId = data?.libraryId ?? null;
  const ready = !offline && Number(tmdbId) > 0;
  const similar = useQuery({ queryKey: ['tmdb-movie', tmdbId, 'similar'], queryFn: () => api.tmdbMovieSimilar(Number(tmdbId)), enabled: ready });
  const collection = useQuery({ queryKey: ['tmdb-movie', tmdbId, 'collection'], queryFn: () => api.tmdbMovieCollection(Number(tmdbId)), enabled: ready });

  useEffect(() => {
    if (libraryId) router.replace({ pathname: '/movie/[id]', params: { id: libraryId } });
  }, [libraryId]);

  if (!data || data.libraryId !== null) {
    return (
      <View style={detailStyles.screen}>
        <LoadState
          error={offline ? 'Movies that aren’t in your library need a connection.' : error ? 'Couldn’t load this movie from TMDB.' : null}
          onRetry={() => void refetch()}
          style={styles.load}
        />
        <DetailChrome />
      </View>
    );
  }

  const movie = data;
  return (
    <View style={detailStyles.screen}>
      <ScrollView style={detailStyles.screen}>
        <DetailHero title={movie.title} backdropUrl={movie.backdropUrl} posterUrl={movie.posterUrl} width={width}>
          <Text style={styles.kind}>Not in your library</Text>
          <DetailTitle
            title={movie.title}
            credit={movie.directors?.length ? `Directed by ${movie.directors.join(', ')}` : ''}
            meta={[movie.year ? String(movie.year) : '', movie.runtime ? hoursMinutes(movie.runtime) : '']}
            rating={movie.rating}
            narrow={width < DETAIL_STACK_WIDTH}
          />
          <ScoreRow scores={movie.scores} score={movie.score} rate={false} />
          <GenreChips genres={movie.genres || []} />
          {movie.trailerKey ? (
            <View style={detailStyles.buttons}>
              <ActionButton label="Trailer" square onPress={() => trailerOpen(movie.trailerKey, movie.title)}><TrailerGlyph /></ActionButton>
            </View>
          ) : null}
          <Synopsis text={movie.overview} />
        </DetailHero>
        <CastRow cast={movie.cast || []} />
        <CollectionRow collection={collection.isPending ? undefined : collection.data ?? null} name={movie.collection?.name} />
        <SimilarRow cards={similar.isPending ? null : (similar.data || []).map((row) => tmdbCard(row, 'movie'))} />
        {similar.data && !similar.data.length ? <View style={styles.bottom} /> : null}
      </ScrollView>
      <DetailChrome />
    </View>
  );
};

const styles = StyleSheet.create({
  load: { flex: 1 },
  bottom: { height: 36 },
  kind: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', color: colors.accent, marginBottom: -4 },
});
