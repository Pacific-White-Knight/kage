import { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '@/theme';

/** A titled, sideways-scrolling row of tiles. `sonic` adds the design's SONIC tag. */
export const Shelf = ({ title, sonic, right, children, empty }: {
  title: string;
  sonic?: boolean;
  right?: ReactNode;
  children?: ReactNode;
  /** Shown instead of tiles (e.g. a feature that's coming soon). */
  empty?: string;
}) => (
  <View style={styles.wrap}>
    <View style={styles.head}>
      <Text style={styles.title}>{title}</Text>
      {sonic ? <Text style={styles.sonic}>SONIC</Text> : null}
      {right ? <View style={{ marginLeft: 'auto' }}>{right}</View> : null}
    </View>
    {empty ? (
      <Text style={styles.empty}>{empty}</Text>
    ) : (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {children}
      </ScrollView>
    )}
  </View>
);

const styles = StyleSheet.create({
  wrap: { gap: 12, marginTop: 24 },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingHorizontal: 20 },
  title: { fontFamily: fonts.displayMedium, fontSize: 19, color: colors.text1 },
  sonic: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 0.8, color: colors.accent },
  row: { gap: 12, paddingHorizontal: 20 },
  empty: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3, paddingHorizontal: 20 },
});
