import { Ionicons } from '@expo/vector-icons';
import { IAlbumCard, MusicAlbumSort } from '@media-ninja/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Artwork } from '@/components/Artwork';
import { usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { colors, MINI_PLAYER_HEIGHT, space } from '@/theme';

const PAGE_SIZE = 60;

const SORTS: { id: MusicAlbumSort; label: string }[] = [
  { id: 'added', label: 'Recently added' },
  { id: 'title', label: 'A–Z' },
  { id: 'artist', label: 'Artist' },
  { id: 'year', label: 'Year' },
];

/** The album library: server-paged grid with search and sort. */
export default function AlbumsScreen() {
  const api = useApi();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const player = usePlayer();
  const { width } = useWindowDimensions();
  const [sort, setSort] = useState<MusicAlbumSort>('added');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const columns = width >= 900 ? 5 : width >= 600 ? 3 : 2;
  const tile = (width - space.page * 2 - space.gap * (columns - 1)) / columns;

  const query = useInfiniteQuery({
    queryKey: ['albums', api.baseUrl, sort, q],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.albums({ offset: pageParam, limit: PAGE_SIZE, sort, q }),
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
  });

  const albums = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const total = query.data?.pages[0]?.total ?? 0;
  const bottomPad = insets.bottom + (player.track ? MINI_PLAYER_HEIGHT : 0) + 24;

  const header = (
    <View style={{ paddingTop: insets.top + 12, gap: 14, marginBottom: 14 }}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Music</Text>
        <Pressable onPress={() => router.push('/settings')} hitSlop={10} accessibilityLabel="Settings">
          <Ionicons name="settings-outline" size={22} color={colors.text2} />
        </Pressable>
      </View>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.text3} />
        <TextInput
          style={styles.searchInput}
          value={text}
          onChangeText={setText}
          placeholder="Search albums and artists"
          placeholderTextColor={colors.text3}
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        {text ? (
          <Pressable onPress={() => setText('')} hitSlop={10} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={colors.text3} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.chips}>
        {SORTS.map((option) => (
          <Pressable
            key={option.id}
            onPress={() => setSort(option.id)}
            style={[styles.chip, sort === option.id && styles.chipActive]}
          >
            <Text style={[styles.chipText, sort === option.id && styles.chipTextActive]}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
      {query.isSuccess ? (
        <Text style={styles.count}>{total.toLocaleString()} {total === 1 ? 'album' : 'albums'}{q ? ` matching "${q}"` : ''}</Text>
      ) : null}
    </View>
  );

  return (
    <FlatList
      key={columns}
      style={styles.screen}
      data={albums}
      numColumns={columns}
      keyExtractor={(album) => album.id}
      columnWrapperStyle={{ gap: space.gap }}
      contentContainerStyle={{ paddingHorizontal: space.page, paddingBottom: bottomPad, gap: 20 }}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <AlbumTile album={item} size={tile} onPress={() => router.push({ pathname: '/album/[id]', params: { id: item.id } })} />
      )}
      onEndReachedThreshold={1.5}
      onEndReached={() => { if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage(); }}
      refreshControl={(
        <RefreshControl
          refreshing={query.isRefetching && !query.isFetchingNextPage}
          onRefresh={() => void query.refetch()}
          tintColor={colors.accent}
          colors={[colors.accent]}
          progressBackgroundColor={colors.surface2}
        />
      )}
      ListEmptyComponent={query.isPending ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
      ) : query.isError ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>{query.error instanceof Error ? query.error.message : 'Could not load albums'}</Text>
          <Pressable onPress={() => void query.refetch()} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
        </View>
      ) : (
        <Text style={styles.emptyText}>{q ? 'No albums match that search.' : 'No music in the library yet.'}</Text>
      )}
      ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={{ marginTop: 8 }} /> : undefined}
      removeClippedSubviews
      windowSize={7}
    />
  );
}

const AlbumTile = ({ album, size, onPress }: { album: IAlbumCard; size: number; onPress: () => void }) => (
  <Pressable onPress={onPress} style={({ pressed }) => [{ width: size }, pressed && { opacity: 0.75 }]}>
    <Artwork url={album.coverUrl} size={size} title={album.title} />
    <Text style={styles.albumTitle} numberOfLines={1}>{album.title}</Text>
    <Text style={styles.albumArtist} numberOfLines={1}>
      {[album.artistName, album.year].filter(Boolean).join(' · ')}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text1, fontSize: 32, fontWeight: '700', letterSpacing: -0.6 },
  search: {
    height: 44,
    borderRadius: 10,
    backgroundColor: colors.surface1,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  searchInput: { flex: 1, color: colors.text1, fontSize: 15, paddingVertical: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surface1 },
  chipActive: { backgroundColor: colors.surface3 },
  chipText: { color: colors.text2, fontSize: 13 },
  chipTextActive: { color: colors.text1, fontWeight: '600' },
  count: { color: colors.text3, fontSize: 12 },
  albumTitle: { color: colors.text1, fontSize: 14, fontWeight: '600', marginTop: 8 },
  albumArtist: { color: colors.text2, fontSize: 12, marginTop: 2 },
  empty: { alignItems: 'center', gap: 12, marginTop: 40 },
  emptyText: { color: colors.text2, fontSize: 14, textAlign: 'center', marginTop: 24 },
  retry: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: colors.surface2 },
  retryText: { color: colors.text1, fontWeight: '600' },
});
