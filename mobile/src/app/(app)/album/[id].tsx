import { Ionicons } from '@expo/vector-icons';
import { ITrack } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Artwork } from '@/components/Artwork';
import { clockText, lengthText, plural } from '@/lib/format';
import { albumQueue, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { colors, MINI_PLAYER_HEIGHT, space } from '@/theme';

/** Album detail: cover, Play/Shuffle and the track list. Tapping a track plays the album from there. */
export default function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const player = usePlayer();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const { data: album, isPending, isError, error, refetch } = useQuery({
    queryKey: ['album', api.baseUrl, id],
    queryFn: () => api.album(id),
    enabled: Boolean(id),
  });

  const queue = useMemo(() => (album ? albumQueue(api, album) : null), [api, album]);
  const totalSeconds = album?.tracks.reduce((sum, track) => sum + (track.duration || 0), 0) ?? 0;
  const multiDisc = new Set(album?.tracks.map((track) => track.discNumber || 1)).size > 1;
  const cover = Math.min(width - space.page * 2, 340);
  const bottomPad = insets.bottom + (player.track ? MINI_PLAYER_HEIGHT : 0) + 24;

  const playFrom = (trackId: string | null, shuffle = false) => {
    if (!queue?.items.length) return;
    if (shuffle) {
      const items = [...queue.items];
      for (let i = items.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      void player.playQueue(items, 0);
      return;
    }
    const index = trackId ? Math.max(0, queue.trackIds.indexOf(trackId)) : 0;
    void player.playQueue(queue.items, index);
  };

  if (isPending) {
    return <ActivityIndicator color={colors.accent} style={{ marginTop: 60 }} />;
  }
  if (isError || !album) {
    return (
      <View style={styles.center}>
        <Text style={styles.meta}>{error instanceof Error ? error.message : 'Could not load this album'}</Text>
        <Pressable onPress={() => void refetch()} style={styles.secondary}><Text style={styles.secondaryText}>Try again</Text></Pressable>
      </View>
    );
  }

  const header = (
    <View style={styles.header}>
      <Artwork url={album.coverUrl} size={cover} title={album.title} radius={10} />
      <Text style={styles.title}>{album.title}</Text>
      <Text style={styles.artist}>{album.artistName}</Text>
      <Text style={styles.meta}>
        {[album.year, plural(album.tracks.length, 'track'), totalSeconds ? lengthText(totalSeconds) : null, album.audioSummary]
          .filter(Boolean).join(' · ')}
      </Text>
      <View style={styles.actions}>
        <Pressable style={({ pressed }) => [styles.primary, pressed && { opacity: 0.85 }]} onPress={() => playFrom(null)} disabled={!queue?.items.length}>
          <Ionicons name="play" size={18} color={colors.onAccent} />
          <Text style={styles.primaryText}>Play</Text>
        </Pressable>
        <Pressable style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.85 }]} onPress={() => playFrom(null, true)} disabled={!queue?.items.length}>
          <Ionicons name="shuffle" size={18} color={colors.text1} />
          <Text style={styles.secondaryText}>Shuffle</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <FlatList
        data={album.tracks}
        keyExtractor={(track) => track.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: bottomPad }}
        renderItem={({ item, index }) => (
          <TrackRow
            track={item}
            showDisc={multiDisc && (index === 0 || (album.tracks[index - 1].discNumber || 1) !== (item.discNumber || 1))}
            albumArtist={album.artistName}
            current={player.track?.id === item.id}
            playing={player.track?.id === item.id && player.playWhenReady}
            onPress={() => playFrom(item.id)}
          />
        )}
      />
    </>
  );
}

const TrackRow = ({ track, showDisc, albumArtist, current, playing, onPress }: {
  track: ITrack;
  showDisc: boolean;
  albumArtist: string;
  current: boolean;
  playing: boolean;
  onPress: () => void;
}) => {
  const playable = Boolean(track.files?.length);
  return (
    <>
      {showDisc ? <Text style={styles.disc}>Disc {track.discNumber || 1}</Text> : null}
      <Pressable
        onPress={onPress}
        disabled={!playable}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface1 }, !playable && { opacity: 0.4 }]}
      >
        <View style={styles.number}>
          {current ? (
            <Ionicons name={playing ? 'volume-high' : 'pause'} size={16} color={colors.accent} />
          ) : (
            <Text style={styles.numberText}>{track.trackNumber ?? '–'}</Text>
          )}
        </View>
        <View style={styles.rowText}>
          <Text style={[styles.trackTitle, current && { color: colors.accent }]} numberOfLines={1}>{track.title}</Text>
          {track.artistName && track.artistName !== albumArtist ? (
            <Text style={styles.trackArtist} numberOfLines={1}>{track.artistName}</Text>
          ) : null}
        </View>
        <Text style={styles.duration}>{track.duration ? clockText(track.duration * 1000) : ''}</Text>
      </Pressable>
    </>
  );
};

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  header: { alignItems: 'center', paddingHorizontal: space.page, paddingTop: 8, paddingBottom: 16 },
  title: { color: colors.text1, fontSize: 24, fontWeight: '700', textAlign: 'center', marginTop: 18, letterSpacing: -0.4 },
  artist: { color: colors.accent, fontSize: 16, fontWeight: '600', marginTop: 6, textAlign: 'center' },
  meta: { color: colors.text2, fontSize: 13, marginTop: 6, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 12, marginTop: 18, alignSelf: 'stretch' },
  primary: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: { color: colors.onAccent, fontSize: 16, fontWeight: '700' },
  secondary: {
    flex: 1,
    height: 46,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.surface2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryText: { color: colors.text1, fontSize: 16, fontWeight: '600' },
  disc: { color: colors.text3, fontSize: 12, fontWeight: '700', paddingHorizontal: space.page, paddingTop: 16, paddingBottom: 4, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: space.page, gap: 12 },
  number: { width: 26, alignItems: 'center' },
  numberText: { color: colors.text3, fontSize: 14, fontVariant: ['tabular-nums'] },
  rowText: { flex: 1, minWidth: 0 },
  trackTitle: { color: colors.text1, fontSize: 15 },
  trackArtist: { color: colors.text2, fontSize: 13, marginTop: 2 },
  duration: { color: colors.text3, fontSize: 13, fontVariant: ['tabular-nums'] },
});
