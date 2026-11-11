import { useEffect, useRef, useState } from 'react';
import { Animated as RNAnimated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, IconName } from '@/components/Icon';
import { Art } from '@/components/ui';
import { useLibrary } from '@/lib/data';
import { downloadPercent } from '@/lib/downloads';
import { useNav } from '@/lib/nav';
import { usePlayer, useProgress } from '@/lib/player';
import { TabKey, useUi } from '@/lib/ui';
import { AudioEngine } from '@modules/audio-engine';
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

/** How far down (dp) the mini player has to be dragged to dismiss it. */
const DISMISS_DY = 48;

/**
 * Floating mini player above the tab bar; tap opens Now Playing. Drag it down to dismiss:
 * playback stops (the notification goes) with an Undo toast; without Undo the queue is cleared.
 */
export const MiniPlayer = ({ bottom }: { bottom: number }) => {
  const player = usePlayer();
  const { setNowPlaying, flash, hideToast } = useUi();
  const [dy] = useState(() => new RNAnimated.Value(0));

  const dismissRef = useRef<() => void>(() => {});
  useEffect(() => {
    dismissRef.current = () => {
    const wasPlaying = player.playWhenReady;
    player.setDismissed(true);
    void AudioEngine.stop().catch(() => {});
    let undone = false;
    const finalize = setTimeout(() => { if (!undone) void AudioEngine.clearQueue().catch(() => {}); }, 4000);
    flash('Playback stopped', {
      label: 'Undo',
      run: () => {
        undone = true;
        clearTimeout(finalize);
        hideToast();
        player.setDismissed(false);
        void AudioEngine.resumeAfterStop(wasPlaying).catch(() => {});
      },
    });
    };
  });

  // The ref is only read inside the gesture callbacks (after render), never during render.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => PanResponder.create({
    // Only clear downward drags; taps still reach the buttons and the card.
    onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_e, g) => dy.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_e, g) => {
      if (g.dy > DISMISS_DY) {
        RNAnimated.timing(dy, { toValue: 140, duration: 160, useNativeDriver: true }).start(() => {
          dismissRef.current();
          dy.setValue(0);
        });
      } else {
        RNAnimated.spring(dy, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
      }
    },
    onPanResponderTerminate: () => RNAnimated.spring(dy, { toValue: 0, useNativeDriver: true }).start(),
  }));

  const track = player.track;
  if (!track || player.dismissed) return null;
  const buffering = player.playWhenReady && player.status === 'buffering';
  const opacity = dy.interpolate({ inputRange: [0, 96], outputRange: [1, 0.2], extrapolate: 'clamp' });
  return (
    <RNAnimated.View {...pan.panHandlers} style={[styles.miniWrap, { bottom, opacity, transform: [{ translateY: dy }] }]}>
      <Pressable onPress={() => setNowPlaying(true)} style={styles.mini} accessibilityLabel="Open now playing" accessibilityHint="Swipe down to stop">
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
    </RNAnimated.View>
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
  const { downloads } = useLibrary();
  // Downloads tab: gold ring while downloading, red dot when one failed.
  const running = downloads.filter((d) => d.state === 'downloading' || d.state === 'queued');
  const ring = running.length ? running.reduce((sum, d) => sum + downloadPercent(d), 0) / running.length / 100 : 0;
  const failed = downloads.some((d) => d.state === 'failed');
  return (
    <View style={[styles.tabBar, { height: TAB_BAR_HEIGHT + insets.bottom, paddingBottom: 16 + insets.bottom }]}>
      {TABS.map((item) => {
        const active = tab === item.key;
        const dl = item.key === 'downloads';
        const color = active ? colors.text1 : dl && running.length ? colors.accent : colors.text2;
        return (
          <Pressable key={item.key} onPress={() => nav.goTab(item.key)} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: active }}>
            <View style={[styles.pill, active && { backgroundColor: colors.accentTint }]}>
              {dl && running.length ? (
                <Svg width={30} height={30} viewBox="0 0 36 36" style={styles.ring}>
                  <Circle cx="18" cy="18" r="15" fill="none" stroke={colors.line} strokeWidth={2.5} />
                  <Circle
                    cx="18"
                    cy="18"
                    r="15"
                    fill="none"
                    stroke={colors.accent}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeDasharray={`${(ring * 94.25).toFixed(1)} 94.25`}
                    transform="rotate(-90 18 18)"
                  />
                </Svg>
              ) : null}
              <Icon name={item.icon} size={dl ? 18 : 24} color={color} strokeWidth={dl ? 2 : 1.8} />
              {dl && failed ? <View style={styles.failDot} /> : null}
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
    <Animated.View
      entering={FadeIn.duration(150)}
      exiting={FadeOut.duration(150)}
      pointerEvents={toast.action ? 'box-none' : 'none'}
      style={[styles.toastWrap, { bottom }]}
    >
      <View style={styles.toast}>
        <Text style={styles.toastText}>{toast.text}</Text>
        {toast.action ? (
          <Pressable onPress={toast.action.run} hitSlop={10}>
            <Text style={styles.toastAction}>{toast.action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
};

// ---------- offline banner ----------

/** Gold cloud-off icon in the Home header while offline (the design dropped the banner). */
export const OfflineIcon = () => {
  const { offline, forced } = useLibrary();
  const { flash } = useUi();
  if (!offline) return null;
  return (
    <Pressable
      onPress={() => flash(forced ? 'Offline mode on · downloads only' : 'Server unreachable · downloads only')}
      style={({ pressed }) => [styles.offlineIcon, pressed && { backgroundColor: colors.surface2 }]}
      accessibilityLabel={forced ? 'Offline mode · Downloads only' : 'Server unreachable · Downloads only'}
    >
      <Icon name="cloudOff" size={20} color={colors.accent} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  miniWrap: { position: 'absolute', left: 8, right: 8, zIndex: 10 },
  mini: {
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
  ring: { position: 'absolute', left: 17, top: 1 },
  failDot: {
    position: 'absolute',
    top: 1,
    right: 15,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.danger,
    borderWidth: 2,
    borderColor: colors.surface1,
  },
  tabLabel: { fontFamily: fonts.uiMedium, fontSize: 12 },
  toastWrap: { position: 'absolute', left: 0, right: 0, zIndex: 60, alignItems: 'center' },
  toast: {
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    backgroundColor: colors.text1,
    elevation: 16,
    maxWidth: '90%',
  },
  toastText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.bg },
  toastAction: { fontFamily: fonts.uiSemi, fontSize: 14, color: '#8A6410', paddingVertical: 4 },
  offlineIcon: { width: 44, height: 44, borderRadius: 22, marginRight: -14, alignItems: 'center', justifyContent: 'center' },
});
