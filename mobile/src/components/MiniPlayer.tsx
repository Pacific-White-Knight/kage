import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePlayer, useProgress } from '@/lib/player';
import { colors, MINI_PLAYER_HEIGHT } from '@/theme';

import { Artwork } from './Artwork';

/** Bottom bar for the current track. Hidden until something has been queued. */
export const MiniPlayer = () => {
  const player = usePlayer();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  if (!player.track) return null;
  const { track } = player;
  const buffering = player.playWhenReady && player.status === 'buffering';

  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom }]}>
      <ProgressLine />
      <View style={styles.row}>
        <Pressable
          style={styles.info}
          onPress={() => { if (track.albumId) router.push({ pathname: '/album/[id]', params: { id: track.albumId } }); }}
          accessibilityRole="button"
          accessibilityLabel={`Now playing ${track.title}. Open album`}
        >
          <Artwork url={track.artworkUrl} size={44} title={track.album || track.title || ''} radius={4} />
          <View style={styles.text}>
            <Text style={styles.title} numberOfLines={1}>{track.title}</Text>
            <Text style={styles.artist} numberOfLines={1}>
              {player.error && !player.isPlaying ? player.error : track.artist}
            </Text>
          </View>
        </Pressable>
        <Pressable onPress={player.toggle} style={styles.button} hitSlop={8} accessibilityLabel={player.playWhenReady ? 'Pause' : 'Play'}>
          {buffering ? (
            <ActivityIndicator color={colors.text1} />
          ) : (
            <Ionicons name={player.playWhenReady ? 'pause' : 'play'} size={26} color={colors.text1} />
          )}
        </Pressable>
        <Pressable
          onPress={player.next}
          style={styles.button}
          hitSlop={8}
          disabled={player.index >= player.queueLength - 1}
          accessibilityLabel="Next track"
        >
          <Ionicons
            name="play-skip-forward"
            size={22}
            color={player.index >= player.queueLength - 1 ? colors.text3 : colors.text1}
          />
        </Pressable>
      </View>
    </View>
  );
};

const ProgressLine = () => {
  const { positionMs, durationMs } = useProgress();
  const fraction = durationMs ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  track: { height: 2, backgroundColor: colors.surface3 },
  fill: { height: 2, backgroundColor: colors.accent },
  row: { height: MINI_PLAYER_HEIGHT - 2, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 4 },
  info: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  text: { flex: 1, minWidth: 0 },
  title: { color: colors.text1, fontSize: 15, fontWeight: '600' },
  artist: { color: colors.text2, fontSize: 13, marginTop: 2 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
