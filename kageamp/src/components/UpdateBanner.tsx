import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppUpdate } from '@/lib/app-update';
import { colors, fonts } from '@/theme';

/** A card at the top while a newer KageAmp is on the server (see app-update.ts). */
export const UpdateBanner = () => {
  const insets = useSafeAreaInsets();
  const { state, install, later } = useAppUpdate();
  if (state.status === 'none') return null;
  const downloading = state.status === 'downloading';
  const text = downloading
    ? `Downloading the update${state.progress !== null ? ` · ${Math.round(state.progress * 100)}%` : '…'}`
    : state.status === 'failed'
      ? state.message
      : `KageAmp ${state.release.version.replace(/\s*\(\d+\)$/, '')} is ready to install`;
  return (
    <View style={[styles.card, { top: insets.top + 8 }]}>
      <Text style={[styles.text, state.status === 'failed' && { color: colors.danger }]} numberOfLines={2}>{text}</Text>
      {downloading ? null : (
        <>
          <Pressable onPress={later} style={styles.button} accessibilityRole="button" hitSlop={4}>
            <Text style={styles.later}>Later</Text>
          </Pressable>
          <Pressable onPress={() => void install()} style={styles.button} accessibilityRole="button" hitSlop={4}>
            <Text style={styles.install}>{state.status === 'failed' ? 'Try again' : 'Update'}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    position: 'absolute', left: 12, right: 12, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingLeft: 16, paddingRight: 8, borderRadius: 14, backgroundColor: colors.surface2,
    borderWidth: 1, borderColor: colors.line, elevation: 8,
  },
  text: { flex: 1, fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
  button: { paddingVertical: 12, paddingHorizontal: 8 },
  later: { fontFamily: fonts.ui, fontSize: 14, color: colors.text2 },
  install: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.accent },
});
