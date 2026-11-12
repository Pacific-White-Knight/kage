import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useConnectivity } from '@/lib/connectivity';
import { colors, fonts } from '@/theme';

import { OfflineIcon } from './icons';

/** The design's offline strip under the status bar; "Go online" when offline mode was chosen. */
export const OfflineBanner = () => {
  const { unreachable, forced, setForced } = useConnectivity();
  return (
    <View style={styles.bar}>
      <OfflineIcon size={16} />
      <Text style={styles.text} numberOfLines={1}>
        {unreachable ? 'Can’t reach your server · showing what’s on this tablet' : 'Offline mode · showing what’s on this tablet'}
      </Text>
      {forced && !unreachable ? (
        <Pressable onPress={() => setForced(false)} style={styles.online} accessibilityRole="button" hitSlop={4}>
          <Text style={styles.onlineText}>Go online</Text>
        </Pressable>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    height: 40, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 32, paddingRight: 20,
    backgroundColor: colors.surface2, borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  text: { flexShrink: 1, fontFamily: fonts.ui, fontSize: 14, color: colors.body },
  online: { marginLeft: 'auto', paddingVertical: 10, paddingHorizontal: 4 },
  onlineText: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.accent },
});
