import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { ReactNode, useEffect, useState } from 'react';
import { Animated, Easing, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useImageSource } from '@/components/Art';
import { hueFor, oklch } from '@/lib/tone';
import { fonts } from '@/theme';

import { SkipIcon } from './icons';

/** The desktop player's palette (Tailwind tokens in web/). */
export const P = {
  ink: '#F2F0EB',
  ink2: '#D6D3CC',
  text2: '#A8A6A0',
  text3: '#85837D',
  bg: '#0B0B0D',
  panel: '#141417f2',
  line: '#2E2E36',
  surface1: '#141417',
  surface2: '#1C1C21',
  accent: '#E8BC5A',
  accentOn: '#1A1200',
  success: '#3DD68C',
  hover: '#ffffff1f',
} as const;

/** Artwork with the session token, or the title's tone gradient (desktop posterTone). */
export const Art = ({ url, title, width, style, children }: {
  url: string | null | undefined;
  title: string;
  width: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) => {
  // Offline: the copy a download saved.
  const source = useImageSource(url, width);
  const h = hueFor(title);
  return (
    <View style={[{ overflow: 'hidden', backgroundColor: P.surface1 }, style]}>
      {source ? (
        <Image
          source={source}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="disk"
          transition={150}
        />
      ) : (
        <LinearGradient
          colors={[oklch(0.40, 0.06, h), oklch(0.22, 0.042, h + 20)]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.8, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 1, borderColor: '#ffffff1a', borderRadius: (StyleSheet.flatten(style)?.borderRadius as number) || 0 }]} />
      {children}
    </View>
  );
};

/** The small gold switch (desktop PlayerSwitch). */
export const SwitchTrack = ({ on }: { on: boolean }) => (
  <View style={[styles.switchTrack, { backgroundColor: on ? P.accent : '#3A3A42' }]}>
    <View style={[styles.switchKnob, { transform: [{ translateX: on ? 16 : 0 }] }]} />
  </View>
);

const DELAYS = [0, 0.18, 0.36, 0.12, 0.3];

/** Five gold bars in a play-triangle (desktop NinjaEqLoader: mn-eq 0.9s, scaleY .25 ↔ 1). */
export const NinjaEqLoader = ({ size = 88 }: { size?: number }) => {
  const [clock] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(clock, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [clock]);
  // A triangle mask isn't cheap in RN: the bars get the triangle's height at their x instead.
  const left = size * 0.14;
  const right = size * 0.06;
  const gap = size * 0.06;
  const barWidth = (size - left - right - gap * 4) / 5;
  return (
    <View style={{ width: size, height: size, flexDirection: 'row', alignItems: 'center', gap, paddingLeft: left, paddingRight: right }}>
      {DELAYS.map((delay, index) => {
        const x = left + index * (barWidth + gap) + barWidth / 2;
        // polygon(14% 0, 96% 50%, 14% 100%): the height left at this x.
        const height = Math.max(4, size * (1 - (x - size * 0.14) / (size * 0.82)));
        const phase = Animated.modulo(Animated.add(clock, 1 - delay / 0.9), 1);
        const scaleY = phase.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.25, 1, 0.25] });
        return (
          <View key={index} style={{ width: barWidth, height, justifyContent: 'flex-end' }}>
            <Animated.View style={{ height: '100%', backgroundColor: P.accent, borderRadius: size * 0.02, transformOrigin: 'bottom', transform: [{ scaleY }] }} />
          </View>
        );
      })}
    </View>
  );
};

/** The design's round icon button (48px; the centre skips are 64px). */
export const CircleBtn = ({ label, onPress, size = 48, children }: { label: string; onPress: () => void; size?: number; children: ReactNode }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({ pressed }) => [
      { width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' },
      pressed && { backgroundColor: P.hover },
    ]}
  >
    {children}
  </Pressable>
);

/** The design's white floating pill: Skip intro / recap / preview, More like this (52px, radius 10). */
export const SkipPill = ({ label, onPress, style }: { label: string; onPress: () => void; style?: StyleProp<ViewStyle> }) => (
  <Pressable onPress={onPress} style={({ pressed }) => [styles.skip, pressed && { backgroundColor: '#fff' }, style]}>
    <Text style={styles.skipText}>{label}</Text>
    <SkipIcon size={16} />
  </Pressable>
);

/** Fades its children in when mounted (the design's kgFade). */
export const FadeIn = ({ duration = 200, style, pointerEvents, children }: {
  duration?: number;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: 'box-none' | 'none' | 'auto';
  children: ReactNode;
}) => {
  const [opacity] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration, useNativeDriver: true }).start();
  }, [opacity, duration]);
  return <Animated.View pointerEvents={pointerEvents} style={[style, { opacity }]}>{children}</Animated.View>;
};

/**
 * Double-tap feedback: a half-ellipse over the left or right 35% (CSS border-radius 0 50% 50% 0),
 * with « −10s or » +30s in the middle.
 */
export const Ripple = ({ side, width, height }: { side: 'L' | 'R'; width: number; height: number }) => {
  const w = width * 0.35;
  const left = side === 'L';
  const d = left
    ? `M0 0H${w / 2}A${w / 2} ${height / 2} 0 0 1 ${w / 2} ${height}H0Z`
    : `M${w} 0H${w / 2}A${w / 2} ${height / 2} 0 0 0 ${w / 2} ${height}H${w}Z`;
  return (
    <FadeIn duration={150} pointerEvents="none" style={[styles.ripple, { width: w }, left ? { left: 0 } : { right: 0 }]}>
      <Svg width={w} height={height} style={StyleSheet.absoluteFill}><Path d={d} fill="#ffffff14" /></Svg>
      <Text style={styles.rippleArrow}>{left ? '«' : '»'}</Text>
      <Text style={styles.rippleText}>{left ? '−10s' : '+30s'}</Text>
    </FadeIn>
  );
};

const styles = StyleSheet.create({
  switchTrack: { width: 36, height: 20, borderRadius: 10, padding: 2 },
  switchKnob: { width: 16, height: 16, borderRadius: 8, backgroundColor: P.ink },
  skip: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10, backgroundColor: P.ink, paddingHorizontal: 22 },
  skipText: { fontFamily: fonts.uiSemi, fontSize: 16, color: P.bg },
  ripple: { position: 'absolute', top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 6 },
  rippleArrow: { fontFamily: fonts.monoMedium, fontSize: 22, lineHeight: 26, color: P.ink },
  rippleText: { fontFamily: fonts.monoMedium, fontSize: 16, color: P.ink },
});
