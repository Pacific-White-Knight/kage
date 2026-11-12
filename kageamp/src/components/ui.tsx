import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { ReactNode, useEffect } from 'react';
import { Pressable, PressableProps, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming,
} from 'react-native-reanimated';

import { useSession } from '@/lib/session';
import { hueFor, initials, tone } from '@/lib/tone';
import { colors, fonts } from '@/theme';

// ---------- art ----------

interface IToneBoxProps {
  hue: number;
  l?: number;
  c?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/** The design's gradient placeholder block. */
export const ToneBox = ({ hue, l, c, style, children }: IToneBoxProps) => {
  const t = tone(hue, l, c);
  return (
    <LinearGradient colors={t.colors} start={t.start} end={t.end} style={style}>
      {children}
    </LinearGradient>
  );
};

interface IArtProps {
  /** Server-relative cover URL. */
  url: string | null | undefined;
  /** Size in dp; omit to fill the parent (use with aspectRatio). */
  size?: number;
  /** Used for the placeholder hue and caption. */
  title: string;
  seed?: string;
  radius?: number;
  /** Show the title on the placeholder (large tiles), like the design. */
  caption?: boolean;
  captionSize?: number;
  /** 'contain': show the whole image (tall audiobook covers) over a blurred copy of itself. */
  fit?: 'cover' | 'contain';
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/** Album art with the Bearer token; the design's gradient tile (with title) when there's no cover. */
export const Art = ({ url, size, title, seed, radius = 8, caption = false, captionSize = 15, fit = 'cover', style, children }: IArtProps) => {
  const { api } = useSession();
  const frame: ViewStyle = size ? { width: size, height: size } : { width: '100%', aspectRatio: 1 };
  const uri = api?.imageUrl(url, Math.round((size || 200) * 2.5)) ?? null;
  return (
    <View style={[frame, { borderRadius: radius, overflow: 'hidden', backgroundColor: colors.surface2 }, style]}>
      {uri && api && fit === 'contain' ? (
        <Image
          source={{ uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined }}
          style={[StyleSheet.absoluteFill, { opacity: 0.45, transform: [{ scale: 1.25 }] }]}
          contentFit="cover"
          blurRadius={18}
          cachePolicy="disk"
          recyclingKey={`${uri}#bg`}
        />
      ) : null}
      {uri && api ? (
        <Image
          source={{ uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined }}
          style={StyleSheet.absoluteFill}
          contentFit={fit}
          cachePolicy="disk"
          transition={150}
          recyclingKey={uri}
          accessibilityLabel={title}
        />
      ) : (
        <ToneBox hue={hueFor(seed || title)} style={[StyleSheet.absoluteFill, styles.toneCaption]}>
          {caption ? <Text style={[styles.caption, { fontSize: captionSize }]} numberOfLines={4}>{title}</Text> : null}
        </ToneBox>
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: colors.outline }]} />
      {children}
    </View>
  );
};

/**
 * Round artist avatar: the artist's photo (from Deezer, via the server) over the design's tinted
 * initials, which show while it loads or when there's no photo.
 */
export const Avatar = ({ name, id, size, fontSize, url }: { name: string; id?: string; size: number; fontSize?: number; url?: string | null }) => {
  const { api } = useSession();
  const uri = url ? api?.imageUrl(url, Math.round(size * 2.5)) ?? null : null;
  return (
    <ToneBox
      hue={hueFor(id || name)}
      l={0.32}
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
    >
      <Text style={{ fontFamily: fonts.display, fontSize: fontSize ?? size * 0.32, color: '#ffffffcc' }}>{initials(name)}</Text>
      {uri && api ? (
        <Image
          source={{ uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="disk"
          transition={150}
          recyclingKey={uri}
          accessibilityLabel={name}
        />
      ) : null}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: 1, borderColor: colors.outline }]} />
    </ToneBox>
  );
};

// ---------- equalizer bars ----------

const EqBar = ({ delay, playing, color }: { delay: number; playing: boolean; color: string }) => {
  const scale = useSharedValue(0.35);
  useEffect(() => {
    if (playing) {
      scale.value = 0.3;
      scale.value = withDelay(delay, withRepeat(withTiming(1, { duration: 400, easing: Easing.inOut(Easing.ease) }), -1, true));
    } else {
      cancelAnimation(scale);
      scale.value = withTiming(0.35, { duration: 200 });
    }
    return () => cancelAnimation(scale);
  }, [playing, delay, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: scale.value }] }));
  return <Animated.View style={[{ flex: 1, height: '100%', backgroundColor: color, borderRadius: 1, transformOrigin: 'bottom' }, style]} />;
};

/** The design's three bouncing bars for "now playing". */
export const Eq = ({ size, playing, color = colors.accent }: { size: number; playing: boolean; color?: string }) => (
  <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: Math.max(1, size * 0.12), width: size, height: size }}>
    {[0, 240, 120].map((delay) => <EqBar key={delay} delay={delay} playing={playing} color={color} />)}
  </View>
);

// ---------- controls ----------

interface IPressyProps extends PressableProps {
  style?: StyleProp<ViewStyle>;
  activeBg?: string;
  children?: ReactNode;
}

/** Pressable with the design's pressed background. */
export const Pressy = ({ style, activeBg = colors.surface1, children, ...rest }: IPressyProps) => (
  <Pressable {...rest} style={({ pressed }) => [style, pressed && { backgroundColor: activeBg }]}>
    {children}
  </Pressable>
);

/** Round 44dp icon button. */
export const IconButton = ({ onPress, children, size = 44, activeBg = colors.surface2, label, disabled }: {
  onPress?: () => void; children: ReactNode; size?: number; activeBg?: string; label?: string; disabled?: boolean;
}) => (
  <Pressy
    onPress={onPress}
    disabled={disabled}
    activeBg={activeBg}
    accessibilityRole="button"
    accessibilityLabel={label}
    hitSlop={4}
    style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}
  >
    {children}
  </Pressy>
);

/** The design's switch (48×28, gold when on). */
export const Toggle = ({ on, onPress, disabled }: { on: boolean; onPress?: () => void; disabled?: boolean }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="switch"
    accessibilityState={{ checked: on, disabled }}
    style={{ width: 48, height: 28, borderRadius: 14, backgroundColor: on ? colors.accent : colors.line, opacity: disabled ? 0.45 : 1 }}
  >
    <View style={{ position: 'absolute', top: 3, left: on ? 23 : 3, width: 22, height: 22, borderRadius: 11, backgroundColor: on ? colors.onAccent : colors.text1 }} />
  </Pressable>
);

/** Pill chip (moods, library tabs, filters). */
export const Chip = ({ label, active, onPress, icon, variant = 'outline', small = false }: {
  label: string; active: boolean; onPress?: () => void; icon?: ReactNode; variant?: 'outline' | 'solid';
  /** The Tracks filter chips: 30 px, 13 px text, clear when off. */
  small?: boolean;
}) => {
  const solid = variant === 'solid';
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.chip,
        solid
          ? { backgroundColor: active ? colors.text1 : colors.surface2, borderColor: 'transparent', height: 34 }
          : { backgroundColor: active ? colors.accent : small ? 'transparent' : colors.surface2, borderColor: active ? colors.accent : colors.line },
        small && { height: 30, paddingHorizontal: 12, gap: 6 },
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      {icon}
      {/* One line, never squeezed: "City pop" was wrapping and clipping in the scrolling row. */}
      <Text
        numberOfLines={1}
        style={[
          styles.chipText,
          small && { fontSize: 13 },
          { color: solid ? (active ? colors.bg : colors.text2) : (active ? colors.onAccent : colors.text1) },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
};

/** "SOON" tag for designed features whose backend isn't built yet. */
export const Soon = () => (
  <View style={styles.soon}><Text style={styles.soonText}>SOON</Text></View>
);

export const SectionTitle = ({ title, aside, right }: { title: string; aside?: string; right?: ReactNode }) => (
  <View style={styles.sectionRow}>
    <Text style={styles.sectionTitle}>{title}</Text>
    {aside ? <Text style={styles.sectionAside}>{aside}</Text> : null}
    {right ? <View style={{ marginLeft: 'auto' }}>{right}</View> : null}
  </View>
);

const styles = StyleSheet.create({
  toneCaption: { padding: 12, justifyContent: 'flex-end' },
  caption: { fontFamily: fonts.display, color: '#ffffffcc', lineHeight: undefined },
  chip: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  chipText: { fontFamily: fonts.uiMedium, fontSize: 14, flexShrink: 0 },
  soon: { paddingHorizontal: 6, height: 18, borderRadius: 4, backgroundColor: colors.surface3, justifyContent: 'center' },
  soonText: { fontFamily: fonts.monoMedium, fontSize: 9, letterSpacing: 0.9, color: colors.text2 },
  sectionRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingHorizontal: 20 },
  sectionTitle: { fontFamily: fonts.displayMedium, fontSize: 21, color: colors.text1 },
  sectionAside: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
});
