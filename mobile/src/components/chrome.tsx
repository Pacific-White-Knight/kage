import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, IconName } from '@/components/Icon';
import { Art } from '@/components/ui';
import { useConnection } from '@/lib/connection';
import { useNav } from '@/lib/nav';
import { usePlayer, useProgress } from '@/lib/player';
import { TabKey, useUi } from '@/lib/ui';
import { colors, fonts, TAB_BAR_HEIGHT } from '@/theme';

// ---------- mini player ----------

const MiniProgress = () => {
  const { positionMs, durationMs } = useProgress();
  const player = usePlayer();
  const total = durationMs || player.track?.durationMs || 0;
  const pct = total > 0 ? Math.min(1, positionMs / total) : 0;
  return (
    <View style={styles.miniTrack}>
      <View style={[styles.miniFill, { width: `${pct * 100}%` }]} />
    </View>
  );
};

/** Floating mini player above the tab bar; tap opens Now Playing. */
export const MiniPlayer = ({ bottom }: { bottom: number }) => {
  const player = usePlayer();
  const { setNowPlaying } = useUi();
  const track = player.track;
  if (!track) return null;
  const buffering = player.playWhenReady && player.status === 'buffering';
  return (
    <Pressable onPress={() => setNowPlaying(true)} style={[styles.mini, { bottom }]} accessibilityLabel="Open now playing">
      <Art url={track.coverPath} size={44} radius={6} title={track.album || track.title || ''} seed={track.albumId || undefined} />
      <View style={styles.miniText}>
        <Text style={styles.miniTitle} numberOfLines={1}>{track.title}</Text>
        <Text style={[styles.miniSub, player.error && !player.isPlaying ? { color: colors.danger } : null]} numberOfLines={1}>
          {player.error && !player.isPlaying ? 'Can’t play this track' : buffering ? 'Loading…' : track.artist}
        </Text>
      </View>
      <Pressable
        onPress={player.toggle}
        style={({ pressed }) => [styles.miniBtn, pressed && { backgroundColor: colors.surface3 }]}
        accessibilityLabel={player.playWhenReady ? 'Pause' : 'Play'}
        hitSlop={4}
      >
        <Icon name={player.playWhenReady ? 'pause' : 'play'} size={22} />
      </Pressable>
      <Pressable
        onPress={player.next}
        style={({ pressed }) => [styles.miniBtn, pressed && { backgroundColor: colors.surface3 }]}
        accessibilityLabel="Next"
        hitSlop={4}
      >
        <Icon name="next" size={20} />
      </Pressable>
      <MiniProgress />
    </Pressable>
  );
};

// ---------- tab bar ----------

const TABS: { key: TabKey; label: string; icon: IconName }[] = [
  { key: 'home', label: 'Home', icon: 'home' },
  { key: 'library', label: 'Library', icon: 'library' },
  { key: 'search', label: 'Search', icon: 'search' },
  { key: 'downloads', label: 'Downloads', icon: 'download' },
];

/** Material-style bottom bar: gold-tinted pill behind the selected icon. */
export const TabBar = () => {
  const { tab } = useUi();
  const nav = useNav();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.tabBar, { height: TAB_BAR_HEIGHT + insets.bottom, paddingBottom: 16 + insets.bottom }]}>
      {TABS.map((item) => {
        const active = tab === item.key;
        const color = active ? colors.text1 : colors.text2;
        return (
          <Pressable key={item.key} onPress={() => nav.goTab(item.key)} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: active }}>
            <View style={[styles.pill, active && { backgroundColor: colors.accentTint }]}>
              <Icon name={item.icon} size={item.key === 'downloads' ? 18 : 24} color={color} strokeWidth={item.key === 'downloads' ? 2 : 1.8} />
            </View>
            <Text style={[styles.tabLabel, { color }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
};

// ---------- toast ----------

export const Toast = ({ bottom }: { bottom: number }) => {
  const { toast } = useUi();
  if (!toast) return null;
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} pointerEvents="none" style={[styles.toastWrap, { bottom }]}>
      <View style={styles.toast}><Text style={styles.toastText}>{toast}</Text></View>
    </Animated.View>
  );
};

// ---------- offline banner ----------

/** Top-of-screen line when the server can't be reached. */
export const OfflineBanner = () => {
  const { online } = useConnection();
  const { flash } = useUi();
  if (online) return null;
  return (
    <View style={styles.banner}>
      <Icon name="cloudOff" size={22} color={colors.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.bannerTitle}>No connection to your server</Text>
        <Text style={styles.bannerSub}>Only downloaded music is available</Text>
      </View>
      <Pressable onPress={() => flash('No downloaded music yet')} hitSlop={6}>
        <Text style={styles.bannerAction}>Shuffle all</Text>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  mini: {
    position: 'absolute',
    left: 8,
    right: 8,
    zIndex: 10,
    height: 64,
    borderRadius: 14,
    backgroundColor: '#1C1C21f2',
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 10,
    paddingRight: 4,
    overflow: 'hidden',
    elevation: 12,
  },
  miniText: { flex: 1, minWidth: 0, gap: 2 },
  miniTitle: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.text1 },
  miniSub: { fontFamily: fonts.ui, fontSize: 12, color: colors.text2 },
  miniBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  miniTrack: { position: 'absolute', left: 12, right: 12, bottom: 0, height: 2, borderRadius: 1, backgroundColor: '#ffffff1f' },
  miniFill: { height: '100%', borderRadius: 1, backgroundColor: colors.accent },
  tabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 11,
    paddingTop: 12,
    paddingHorizontal: 8,
    backgroundColor: colors.surface1,
    borderTopWidth: 1,
    borderTopColor: colors.surface2,
    flexDirection: 'row',
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  pill: { width: 64, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { fontFamily: fonts.uiMedium, fontSize: 12 },
  toastWrap: { position: 'absolute', left: 0, right: 0, zIndex: 60, alignItems: 'center' },
  toast: {
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.text1,
    elevation: 16,
    maxWidth: '90%',
  },
  toastText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.bg },
  banner: {
    marginHorizontal: 12,
    marginBottom: 8,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 12,
    borderRadius: 12,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bannerTitle: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.text1 },
  bannerSub: { fontFamily: fonts.ui, fontSize: 12, color: colors.text2 },
  bannerAction: { fontFamily: fonts.uiSemi, fontSize: 13, color: colors.accent, paddingVertical: 8, paddingHorizontal: 4 },
});
