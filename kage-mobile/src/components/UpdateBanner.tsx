import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { useAppUpdate } from '@/lib/app-update';
import { colors, fonts } from '@/theme';

/** A strip under the status bar while a newer Kage is on the server (see app-update.ts). */
export const UpdateBanner = ({ update }: { update: ReturnType<typeof useAppUpdate> }) => {
  const { state, install, later } = update;
  if (state.status === 'none') return null;
  const downloading = state.status === 'downloading';
  const text = downloading
    ? `Downloading the update${state.progress !== null ? ` · ${Math.round(state.progress * 100)}%` : '…'}`
    : state.status === 'failed'
      ? state.message
      : `Kage ${state.release.version.replace(/\s*\(\d+\)$/, '')} is ready to install`;
  return (
    <View style={styles.bar}>
      <Text style={[styles.text, state.status === 'failed' && { color: colors.danger }]} numberOfLines={1}>{text}</Text>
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
  bar: {
    height: 40, flexDirection: 'row', alignItems: 'center', gap: 16, paddingLeft: 32, paddingRight: 20,
    backgroundColor: colors.surface2, borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  text: { flexShrink: 1, marginRight: 'auto', fontFamily: fonts.ui, fontSize: 14, color: colors.body },
  button: { paddingVertical: 10, paddingHorizontal: 4 },
  later: { fontFamily: fonts.ui, fontSize: 14, color: colors.body },
  install: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.accent },
});
