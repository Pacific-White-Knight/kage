import { IHistoryItem, IMovieCard, ISeriesCard } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Poster } from '@/components/Poster';
import { Shelf } from '@/components/Shelf';
import { progressRatio } from '@/lib/format';
import { playOpen } from '@/lib/play';
import { useApi, useSession } from '@/lib/session';
import { colors, fonts } from '@/theme';

const continuePlay = (item: IHistoryItem) => {
  if (item.fileId && (item.itemKind === 'movie' || item.itemKind === 'episode')) {
    playOpen({ fileId: item.fileId, itemKind: item.itemKind, itemId: item.itemId, start: item.playback.positionSeconds });
  } else if (item.itemKind === 'movie') {
    router.push({ pathname: '/movie/[id]', params: { id: item.itemId } });
  } else if (item.seriesId) {
    router.push({ pathname: '/show/[id]', params: { id: item.seriesId } });
  }
};

/** Continue watching, then recently added movies and shows. */
export default function HomeScreen() {
  const api = useApi();
  const { state, signOut } = useSession();
  const { data, error, refetch, isRefetching, isPending } = useQuery({ queryKey: ['home'], queryFn: () => api.home() });

  // Back from the player: the resume points moved.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const continueItems = (data?.continueWatching || []).filter((item) => item.itemKind === 'movie' || item.itemKind === 'episode');

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.accent} />}
      >
        <View style={styles.header}>
          <Text style={styles.brand}>Kage</Text>
          <Pressable onPress={() => void signOut()} hitSlop={8} accessibilityRole="button">
            <Text style={styles.signOut}>{state.status === 'signedIn' ? `${state.user.username} · Sign out` : 'Sign out'}</Text>
          </Pressable>
        </View>

        {isPending ? <ActivityIndicator color={colors.accent} style={{ marginTop: 48 }} /> : null}
        {error && !data ? (
          <View style={styles.message}>
            <Text style={styles.messageText}>Couldn’t reach your server.</Text>
            <Pressable onPress={() => void refetch()} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
          </View>
        ) : null}

        <Shelf<IHistoryItem>
          title="Continue watching"
          items={continueItems}
          keyOf={(item) => `${item.itemKind}:${item.itemId}`}
          render={(item) => (
            <Poster
              shape="wide"
              width={260}
              url={item.stillUrl || item.backdropUrl || item.posterUrl}
              title={item.title}
              sub={item.subtitle}
              progress={progressRatio(item.playback)}
              onPress={() => continuePlay(item)}
            />
          )}
        />
        <Shelf<IMovieCard>
          title="Recently added movies"
          items={data?.recentlyAdded.movies || []}
          keyOf={(movie) => movie.id}
          render={(movie) => (
            <Poster
              width={124}
              url={movie.posterUrl}
              title={movie.title}
              sub={movie.year ? String(movie.year) : undefined}
              progress={progressRatio(movie.playback)}
              onPress={() => router.push({ pathname: '/movie/[id]', params: { id: movie.id } })}
            />
          )}
        />
        <Shelf<ISeriesCard>
          title="Recently added shows"
          items={data?.recentlyAdded.series || []}
          keyOf={(show) => show.id}
          render={(show) => (
            <Poster
              width={124}
              url={show.posterUrl}
              title={show.title}
              sub={show.year ? String(show.year) : undefined}
              onPress={() => router.push({ pathname: '/show/[id]', params: { id: show.id } })}
            />
          )}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingBottom: 48 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 12 },
  brand: { fontFamily: fonts.display, fontSize: 30, color: colors.text1, letterSpacing: -0.6 },
  signOut: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  message: { alignItems: 'center', gap: 12, marginTop: 48 },
  messageText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2 },
  retry: { paddingHorizontal: 18, height: 40, borderRadius: 20, backgroundColor: colors.surface2, justifyContent: 'center' },
  retryText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
});
