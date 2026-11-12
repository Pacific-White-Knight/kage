import { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';

import { colors, fonts } from '@/theme';

/** Marks a feature that's shown but not built yet (KageAmp's tag). */
export const Soon = ({ style }: { style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.soon, style]}><Text style={styles.soonText}>SOON</Text></View>
);

/** Row heading: Bricolage 22 title, mono count, optional right side. */
export const SectionHeader = ({ title, count, right, style }: {
  title: string;
  count?: string;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) => (
  <View style={[styles.sectionHead, style]}>
    <Text style={styles.sectionTitle}>{title}</Text>
    {count ? <Text style={styles.sectionCount}>{count}</Text> : null}
    {right ? <View style={styles.sectionRight}>{right}</View> : null}
  </View>
);

/** Gold "See all" / "Clear all" style text action. */
export const TextAction = ({ label, onPress, style }: { label: string; onPress: () => void; style?: StyleProp<ViewStyle> }) => (
  <Pressable onPress={onPress} style={[styles.textAction, style]} hitSlop={4} accessibilityRole="button">
    {({ pressed }) => <Text style={[styles.textActionLabel, pressed && { color: colors.accentHover }]}>{label}</Text>}
  </Pressable>
);

/** Thin progress bar along the bottom of artwork. */
export const ArtProgress = ({ ratio }: { ratio: number }) => (
  <View style={styles.artTrack}>
    <View style={[styles.artFill, { width: `${Math.max(2, Math.round(ratio * 100))}%` }]} />
  </View>
);

/** Rounded progress bar (hero, detail poster). */
export const ProgressLine = ({ ratio, style }: { ratio: number; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.lineTrack, style]}>
    <View style={[styles.lineFill, { width: `${Math.max(2, Math.round(ratio * 100))}%` }]} />
  </View>
);

/** The design's dashed empty box. */
export const EmptyBox = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.empty, style]}>{children}</View>
);

/** Loading spinner, or the error with Try again. */
export const LoadState = ({ error, onRetry, style }: { error: string | null; onRetry: () => void; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.load, style]}>
    {error ? (
      <>
        <Text style={styles.loadText}>{error}</Text>
        <Pressable onPress={onRetry} style={({ pressed }) => [styles.retry, pressed && { backgroundColor: colors.surface3 }]}>
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      </>
    ) : <ActivityIndicator color={colors.accent} />}
  </View>
);

const styles = StyleSheet.create({
  soon: { paddingHorizontal: 6, height: 18, borderRadius: 4, backgroundColor: colors.surface3, justifyContent: 'center' },
  soonText: { fontFamily: fonts.monoMedium, fontSize: 9, letterSpacing: 0.9, color: colors.text2 },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', gap: 12, paddingHorizontal: 32 },
  sectionTitle: { fontFamily: fonts.displayMedium, fontSize: 22, color: colors.text1 },
  sectionCount: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3 },
  sectionRight: { marginLeft: 'auto' },
  textAction: { paddingVertical: 8 },
  textActionLabel: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.accent },
  artTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: '#00000066' },
  artFill: { height: '100%', backgroundColor: colors.accent },
  lineTrack: { height: 4, borderRadius: 2, backgroundColor: '#ffffff26', overflow: 'hidden' },
  lineFill: { height: '100%', borderRadius: 2, backgroundColor: colors.accent },
  empty: {
    paddingVertical: 36, paddingHorizontal: 24, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, borderRadius: 10,
    alignItems: 'center',
  },
  load: { alignItems: 'center', justifyContent: 'center', gap: 14, paddingVertical: 64 },
  loadText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center' },
  retry: { paddingHorizontal: 18, height: 40, borderRadius: 20, backgroundColor: colors.surface2, justifyContent: 'center' },
  retryText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
});
