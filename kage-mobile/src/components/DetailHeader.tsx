import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '@/lib/session';
import { colors, fonts } from '@/theme';

/** Backdrop with a fade into the page, a back button, title and meta line. */
export const DetailHeader = ({ backdropUrl, title, meta, children }: {
  backdropUrl: string | null | undefined;
  title: string;
  meta: string;
  children?: ReactNode;
}) => {
  const { api } = useSession();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // Tablets and landscape: don't let the backdrop eat the whole screen.
  const height = Math.min(width * 0.5625, 360) + insets.top;
  const uri = api?.imageUrl(backdropUrl, Math.round(Math.min(width, 1280) * 2)) ?? null;
  return (
    <View>
      <View style={{ height }}>
        {uri && api ? (
          <Image
            source={{ uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="disk"
            transition={200}
          />
        ) : null}
        <LinearGradient colors={['transparent', colors.bg]} style={styles.fade} />
        <Pressable onPress={() => router.back()} style={[styles.back, { top: insets.top + 8 }]} hitSlop={8} accessibilityLabel="Back">
          <Text style={styles.backText}>‹</Text>
        </Pressable>
      </View>
      <View style={styles.body}>
        <Text style={styles.title}>{title}</Text>
        {meta ? <Text style={styles.meta}>{meta}</Text> : null}
        {children}
      </View>
    </View>
  );
};

export const DetailLoading = ({ error, onRetry }: { error: string | null; onRetry: () => void }) => (
  <View style={styles.loading}>
    {error ? (
      <>
        <Text style={styles.meta}>{error}</Text>
        <Pressable onPress={onRetry} style={styles.button}><Text style={styles.buttonText}>Try again</Text></Pressable>
      </>
    ) : <ActivityIndicator color={colors.accent} />}
  </View>
);

/** The gold Play / Resume button. */
export const PlayButton = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} style={({ pressed }) => [styles.play, pressed && { opacity: 0.85 }]} accessibilityRole="button">
    <Text style={styles.playText}>▶  {label}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '60%' },
  back: {
    position: 'absolute', left: 12, width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#0b0b0dcc', alignItems: 'center', justifyContent: 'center',
  },
  backText: { color: colors.text1, fontSize: 28, lineHeight: 30, marginTop: -2 },
  body: { paddingHorizontal: 20, gap: 8, marginTop: -24 },
  title: { fontFamily: fonts.display, fontSize: 28, color: colors.text1, letterSpacing: -0.4 },
  meta: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, backgroundColor: colors.bg },
  button: { paddingHorizontal: 18, height: 40, borderRadius: 20, backgroundColor: colors.surface2, justifyContent: 'center' },
  buttonText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
  play: {
    height: 48, borderRadius: 24, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
    alignSelf: 'flex-start', paddingHorizontal: 28,
  },
  playText: { fontFamily: fonts.uiSemi, fontSize: 16, color: colors.onAccent },
});
