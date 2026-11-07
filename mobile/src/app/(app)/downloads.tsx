import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OfflineBanner } from '@/components/chrome';
import { Soon } from '@/components/ui';
import { useUi } from '@/lib/ui';
import { CHROME_BOTTOM, colors, fonts } from '@/theme';

/**
 * Downloads tab as designed. Downloading (phase 3 in mobile/PLAN.md) isn't built yet, so this is
 * the designed empty state plus the storage line.
 */
export default function DownloadsScreen() {
  const { openSheet } = useUi();
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 16 }}>
        <OfflineBanner />
        <View style={styles.header}>
          <Text style={styles.h1}>Downloads</Text>
          <Soon />
        </View>

        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>No downloads yet</Text>
          <Text style={styles.emptyText}>
            Tap the download button on an album or playlist to keep it on this phone. Downloads are coming in a later update.
          </Text>
        </View>

        <View style={styles.storage}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={styles.storageLabel}>On this device</Text>
            <Text style={styles.storageValue}>0 MB</Text>
          </View>
          <View style={styles.track}><View style={[styles.fill, { width: '1%' }]} /></View>
          <Pressable onPress={() => openSheet({ kind: 'settings' })} hitSlop={6} style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
            <Text style={styles.link}>Download settings</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 20, paddingRight: 8, height: 48, marginTop: 6 },
  h1: { fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.64, color: colors.text1 },
  emptyBox: {
    marginTop: 24,
    marginHorizontal: 20,
    paddingVertical: 48,
    paddingHorizontal: 24,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    borderRadius: 12,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontFamily: fonts.displayMedium, fontSize: 19, color: colors.text1 },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text3, textAlign: 'center' },
  storage: { gap: 8, paddingHorizontal: 20, paddingTop: 20 },
  storageLabel: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
  storageValue: { marginLeft: 'auto', fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.surface3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  link: { fontFamily: fonts.ui, fontSize: 13, color: colors.accent },
});
