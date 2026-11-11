import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailHeader, DetailLoading, PlayButton } from '@/components/DetailHeader';
import { clockText, resumeSeconds, runtimeText } from '@/lib/format';
import { fileSummary, playOpen } from '@/lib/play';
import { useApi } from '@/lib/session';
import { colors, fonts } from '@/theme';

/** A movie: backdrop, details, Play / Resume (the first file). */
export default function MovieScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const { data: movie, error, refetch } = useQuery({ queryKey: ['movie', id], queryFn: () => api.movie(id) });
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (!movie) return <DetailLoading error={error ? 'Couldn’t load this movie.' : null} onRetry={() => void refetch()} />;

  const file = movie.files?.[0];
  const resume = resumeSeconds(movie.playback);
  const meta = [movie.year, runtimeText(movie.runtime), movie.rating, (movie.genres || []).slice(0, 2).join(', ')]
    .filter(Boolean).join(' · ');

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <DetailHeader backdropUrl={movie.backdropUrl || movie.posterUrl} title={movie.title} meta={meta}>
        {file ? (
          <View style={styles.actions}>
            <PlayButton
              label={resume ? `Resume from ${clockText(resume)}` : 'Play'}
              onPress={() => playOpen({ fileId: file.id, itemKind: 'movie', itemId: movie.id, start: resume })}
            />
            {resume ? (
              <Pressable onPress={() => playOpen({ fileId: file.id, itemKind: 'movie', itemId: movie.id, start: 0 })} hitSlop={8}>
                <Text style={styles.link}>Play from the start</Text>
              </Pressable>
            ) : null}
          </View>
        ) : <Text style={styles.meta}>No file for this movie.</Text>}
        {file ? <Text style={styles.file}>{fileSummary(file)}</Text> : null}
        {movie.overview ? <Text style={styles.overview}>{movie.overview}</Text> : null}
      </DetailHeader>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 20, flexWrap: 'wrap', marginTop: 12 },
  link: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text2 },
  meta: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  file: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, marginTop: 6 },
  overview: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: colors.text2, marginTop: 10 },
});
