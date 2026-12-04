import { ComponentType } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDownloads } from '@/lib/downloads';
import { TabKey, tabGo } from '@/lib/tabs';
import { colors, fonts, TAB_BAR_HEIGHT } from '@/theme';

import { DownloadIcon, HomeIcon, LiveIcon, MoviesIcon, SearchIcon, TvIcon } from './icons';

const TABS: [TabKey, string, ComponentType<{ size?: number; color?: string }>][] = [
  ['home', 'Home', HomeIcon],
  ['movies', 'Movies', MoviesIcon],
  ['tv', 'TV', TvIcon],
  ['live', 'Live', LiveIcon],
  ['search', 'Search', SearchIcon],
  ['downloads', 'Downloads', DownloadIcon],
];

const ITEM_WIDTH = 112;
const GAP = 8;

/**
 * The bottom bar: 84 px, six 112 px items; the active tab's icon and label turn gold, with nothing
 * behind them (as in KageAmp). A gold dot on Downloads while something downloads. Items narrow on
 * phones so all six fit.
 */
export const TabBar = ({ active }: { active: TabKey | null }) => {
  const insets = useSafeAreaInsets();
  const { activeId } = useDownloads();
  const { width } = useWindowDimensions();
  const itemWidth = Math.min(ITEM_WIDTH, Math.floor((width - 16 - GAP * (TABS.length - 1)) / TABS.length));
  return (
    <View style={[styles.bar, { height: TAB_BAR_HEIGHT + insets.bottom, paddingBottom: insets.bottom }]}>
      <View style={styles.row}>
        {TABS.map(([key, label, Icon]) => {
          const on = key === active;
          const color = on ? colors.accent : colors.text2;
          return (
            <Pressable
              key={key}
              onPress={() => tabGo(key)}
              style={[styles.item, { width: itemWidth }]}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={label}
            >
              <View style={styles.pill}>
                <Icon size={22} color={color} />
                {key === 'downloads' && activeId ? <View style={styles.dot} /> : null}
              </View>
              <Text style={[styles.label, { color }]} numberOfLines={1}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: 1, borderTopColor: colors.surface2,
    backgroundColor: colors.bg, alignItems: 'center', paddingTop: 8,
  },
  row: { flexDirection: 'row', gap: GAP },
  item: { alignItems: 'center', gap: 4 },
  pill: { width: 64, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.uiMedium, fontSize: 12 },
  // An 8 px dot with the design's 2 px ring in the bar's colour.
  dot: {
    position: 'absolute', top: 0, right: 12, width: 12, height: 12, borderRadius: 6, backgroundColor: colors.accent,
    borderWidth: 2, borderColor: colors.bg,
  },
});
