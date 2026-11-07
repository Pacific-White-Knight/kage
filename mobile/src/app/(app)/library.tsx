import { IAlbumCard, IMusicArtist, IMusicPlaylist, IMusicTrack } from '@media-ninja/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OfflineBanner } from '@/components/chrome';
import { Icon } from '@/components/Icon';
import { AlbumTile, ArtistRow, TrackRow } from '@/components/rows';
import { Chip, Pressy, ToneBox } from '@/components/ui';
import { plural } from '@/lib/format';
import { keys } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { trackItem, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { hueFor } from '@/lib/tone';
import { CHROME_BOTTOM, colors, fonts } from '@/theme';

type LibTab = 'albums' | 'artists' | 'tracks' | 'playlists';
const TABS: { key: LibTab; label: string }[] = [
  { key: 'albums', label: 'Albums' },
  { key: 'artists', label: 'Artists' },
  { key: 'tracks', label: 'Tracks' },
  { key: 'playlists', label: 'Playlists' },
];
const PAGE = 60;

const nextOffset = (last: { offset: number; limit: number; total: number }) =>
  (last.offset + last.limit < last.total ? last.offset + last.limit : undefined);

type Row =
  | { kind: 'albums'; pair: IAlbumCard[] }
  | { kind: 'artist'; artist: IMusicArtist }
  | { kind: 'track'; track: IMusicTrack; index: number }
  | { kind: 'playlist'; playlist: IMusicPlaylist };

export default function LibraryScreen() {
  const api = useApi();
  const nav = useNav();
  const player = usePlayer();
  const [tab, setTab] = useState<LibTab>('albums');
  const [downloadedOnly, setDownloadedOnly] = useState(false);

  const albums = useInfiniteQuery({
    queryKey: ['music', 'albums', 'title'],
    queryFn: ({ pageParam }) => api.albums({ sort: 'title', offset: pageParam, limit: PAGE }),
    initialPageParam: 0,
    getNextPageParam: nextOffset,
    enabled: tab === 'albums',
  });
  const artists = useInfiniteQuery({
    queryKey: ['music', 'artists'],
    queryFn: ({ pageParam }) => api.artists({ offset: pageParam, limit: PAGE }),
    initialPageParam: 0,
    getNextPageParam: nextOffset,
    enabled: tab === 'artists',
  });
  const tracks = useInfiniteQuery({
    queryKey: ['music', 'tracks', 'title'],
    queryFn: ({ pageParam }) => api.tracks({ offset: pageParam, limit: 100 }),
    initialPageParam: 0,
    getNextPageParam: nextOffset,
    enabled: tab === 'tracks',
  });
  const playlists = useQuery({ queryKey: keys.playlists, queryFn: () => api.playlists(), enabled: tab === 'playlists' });

  const active = tab === 'albums' ? albums : tab === 'artists' ? artists : tab === 'tracks' ? tracks : null;
  const total = downloadedOnly ? 0
    : tab === 'playlists' ? playlists.data?.length ?? 0
      : active?.data?.pages[0]?.total ?? 0;

  const allTracks = tracks.data?.pages.flatMap((page) => page.items) ?? [];
  let rows: Row[] = [];
  if (!downloadedOnly) {
    if (tab === 'albums') {
      const list = albums.data?.pages.flatMap((page) => page.items) ?? [];
      for (let i = 0; i < list.length; i += 2) rows.push({ kind: 'albums', pair: list.slice(i, i + 2) });
    } else if (tab === 'artists') {
      rows = (artists.data?.pages.flatMap((page) => page.items) ?? []).map((artist) => ({ kind: 'artist' as const, artist }));
    } else if (tab === 'tracks') {
      rows = allTracks.map((track, index) => ({ kind: 'track' as const, track, index }));
    } else {
      rows = (playlists.data ?? []).map((playlist) => ({ kind: 'playlist' as const, playlist }));
    }
  }
  const loading = !downloadedOnly && (tab === 'playlists' ? playlists.isLoading : !!active?.isLoading);
  const error = tab === 'playlists' ? playlists.error : active?.error;

  const renderRow = ({ item }: { item: Row }) => {
    switch (item.kind) {
      case 'albums':
        return (
          <View style={styles.gridRow}>
            {item.pair.map((album) => <AlbumTile key={album.id} album={album} onPress={() => nav.openAlbum(album.id)} />)}
            {item.pair.length === 1 ? <View style={{ flex: 1 }} /> : null}
          </View>
        );
      case 'artist':
        return <View style={{ paddingHorizontal: 8 }}><ArtistRow artist={item.artist} onPress={() => nav.openArtist(item.artist.id)} /></View>;
      case 'track':
        return (
          <View style={{ paddingHorizontal: 8 }}>
            <TrackRow
              track={item.track}
              sub={`${item.track.artistName} · ${item.track.albumTitle}`}
              onPress={() => void player.playTracks(allTracks.map(trackItem), item.index, { kind: 'Library', name: 'All tracks', nav: null })}
            />
          </View>
        );
      default: {
        const p = item.playlist;
        const liked = p.kind === 'liked';
        return (
          <View style={{ paddingHorizontal: 8 }}>
            <Pressy onPress={() => nav.openPlaylist(p.id)} style={styles.playlistRow}>
              <ToneBox hue={liked ? 80 : hueFor(p.id)} l={liked ? 0.62 : 0.36} c={liked ? 0.12 : 0.08} style={styles.playlistArt}>
                {liked ? <Icon name="heart" size={22} color={colors.onAccent} filled /> : null}
              </ToneBox>
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>{p.name}</Text>
                <Text style={styles.rowSub}>{plural(p.trackCount, 'track')}</Text>
              </View>
              <Icon name="chevronRight" size={16} color={colors.text3} />
            </Pressy>
          </View>
        );
      }
    }
  };

  const header = (
    <View style={{ gap: 16, paddingTop: 6, paddingBottom: 12 }}>
      <OfflineBanner />
      <View style={styles.header}>
        <Text style={styles.h1}>Library</Text>
        <Pressable
          onPress={() => setDownloadedOnly((on) => !on)}
          style={[styles.dlChip, downloadedOnly && { backgroundColor: colors.accent, borderColor: colors.accent }]}
        >
          <Icon name="download" size={15} color={downloadedOnly ? colors.onAccent : colors.text1} strokeWidth={2} />
          <Text style={[styles.dlChipText, downloadedOnly && { color: colors.onAccent }]}>Downloaded</Text>
        </Pressable>
      </View>
      <View style={styles.tabsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingLeft: 20 }} style={{ flex: 1 }}>
          {TABS.map((t) => <Chip key={t.key} label={t.label} variant="solid" active={tab === t.key} onPress={() => setTab(t.key)} />)}
        </ScrollView>
        <Text style={styles.count}>{total}</Text>
      </View>
    </View>
  );

  const empty = downloadedOnly ? (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle}>Nothing downloaded here</Text>
      <Text style={styles.emptyText}>Tap the download button on an album or playlist to keep it on this device. Downloads are coming soon.</Text>
    </View>
  ) : loading ? (
    <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
  ) : error ? (
    <Text style={styles.errorText}>{error.message}</Text>
  ) : undefined;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <FlatList
        data={rows}
        keyExtractor={(row, i) => (row.kind === 'albums' ? `a${row.pair[0]?.id}` : row.kind === 'artist' ? row.artist.id
          : row.kind === 'track' ? `${row.track.id}-${row.index}` : row.kind === 'playlist' ? row.playlist.id : String(i))}
        renderItem={renderRow}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 16 }}
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (active?.hasNextPage && !active.isFetchingNextPage) void active.fetchNextPage();
        }}
        ListFooterComponent={active?.isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : undefined}
        initialNumToRender={12}
        windowSize={9}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 12, height: 44 },
  h1: { fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.64, color: colors.text1 },
  dlChip: {
    marginLeft: 'auto',
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dlChipText: { fontFamily: fonts.uiMedium, fontSize: 13, color: colors.text1 },
  tabsRow: { flexDirection: 'row', alignItems: 'center' },
  count: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, paddingLeft: 8, paddingRight: 20 },
  gridRow: { flexDirection: 'row', gap: 14, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 16 },
  playlistRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8 },
  playlistArt: {
    width: 56,
    height: 56,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.outline,
  },
  rowTitle: { fontFamily: fonts.uiMedium, fontSize: 16, color: colors.text1 },
  rowSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  emptyBox: {
    marginTop: 24,
    marginHorizontal: 20,
    paddingVertical: 48,
    paddingHorizontal: 24,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    borderRadius: 12,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontFamily: fonts.displayMedium, fontSize: 19, color: colors.text1 },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text3, textAlign: 'center' },
  errorText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center', marginTop: 40, paddingHorizontal: 32 },
});
