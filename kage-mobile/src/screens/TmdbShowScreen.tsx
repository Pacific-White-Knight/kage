import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import {
  ActionButton, CastRow, DETAIL_STACK_WIDTH, DetailChrome, DetailHero, detailStyles, DetailTitle, GenreChips, ScoreRow, SimilarRow, Synopsis,
} from '@/components/detail';
import { tmdbCard } from '@/lib/cards';
import { TrailerGlyph } from '@/components/icons';
import { LoadState } from '@/components/ui';
import { useOffline } from '@/lib/connectivity';
import { useApi } from '@/lib/session';
import { trailerOpen } from '@/lib/trailer';
import { seasonsText, showYears } from '@/lib/video';
import { colors, fonts } from '@/theme';

/**
 * A show that isn't in the library (from a person's filmography), filled from TMDB: the show
 * page's header, synopsis and cast, with nothing to play and no episodes; then TMDB's "More like
 * this" (none of the library's shows). One that is in the library opens its real page.
 */
export const TmdbShowScreen = () => {
  const { tmdbId } = useLocalSearchParams<{ tmdbId: string }>();
  const api = useApi();
  const offline = useOffline();
  const { width } = useWindowDimensions();
  const { data, error, refetch } = useQuery({
    queryKey: ['tmdb-show', tmdbId],
    queryFn: () => api.tmdbSeries(Number(tmdbId)),
    enabled: !offline && Number(tmdbId) > 0,
  });
  const libraryId = data?.libraryId ?? null;
  const similar = useQuery({
    queryKey: ['tmdb-show', tmdbId, 'similar'],
    queryFn: () => api.tmdbSeriesSimilar(Number(tmdbId)),
    enabled: !offline && Number(tmdbId) > 0,
  });

  useEffect(() => {
    if (libraryId) router.replace({ pathname: '/show/[id]', params: { id: libraryId } });
  }, [libraryId]);

  if (!data || data.libraryId !== null) {
    return (
      <View style={detailStyles.screen}>
        <LoadState
          error={offline ? 'Shows that aren’t in your library need a connection.' : error ? 'Couldn’t load this show from TMDB.' : null}
          onRetry={() => void refetch()}
          style={styles.load}
        />
        <DetailChrome />
      </View>
    );
  }

  const show = data;
  return (
    <View style={detailStyles.screen}>
      <ScrollView style={detailStyles.screen}>
        <DetailHero title={show.title} backdropUrl={show.backdropUrl} posterUrl={show.posterUrl} width={width}>
          <Text style={styles.kind}>Not in your library</Text>
          <DetailTitle
            title={show.title}
            credit={show.creators?.length ? `Created by ${show.creators.join(', ')}` : ''}
            meta={[
              showYears(show),
              show.seasonCount ? seasonsText(show.seasonCount) : '',
              show.episodeCount ? `${show.episodeCount} episodes` : '',
            ]}
            rating={show.rating}
            narrow={width < DETAIL_STACK_WIDTH}
          />
          <ScoreRow scores={show.scores} score={show.score} rate={false} />
          <GenreChips genres={show.genres || []} />
          {show.trailerKey ? (
            <View style={detailStyles.buttons}>
              <ActionButton label="Trailer" square onPress={() => trailerOpen(show.trailerKey, show.title)}><TrailerGlyph /></ActionButton>
            </View>
          ) : null}
          <Synopsis text={show.overview} />
        </DetailHero>
        <CastRow cast={show.cast || []} />
        <SimilarRow cards={similar.isPending ? null : (similar.data || []).map((row) => tmdbCard(row, 'show'))} />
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
