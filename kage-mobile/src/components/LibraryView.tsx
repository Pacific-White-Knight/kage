import { useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View,
} from 'react-native';

import {
  FacetKey, FILTERS_CLEARED, filtersActive, LibraryKind, SORT_DIRS, SORTS, STATUS_OPTIONS, useLibraryFilters,
} from '@/lib/library-state';
import { colors, fonts } from '@/theme';

import { AvatarMenu } from './AvatarMenu';
import { SortIcon } from './icons';
import { ListSheet } from './ListSheet';
import { IPosterCard, PosterCard } from './PosterCard';
import { EmptyBox, LoadState } from './ui';

export interface IFacet {
  key: FacetKey;
  label: string;
  options: { value: string; label: string; n: number }[];
}

interface ILibraryViewProps {
  kind: LibraryKind;
  title: string;
  /** "1,284" or "12 of 1,284". */
  countText: string;
  cards: IPosterCard[];
  facets: IFacet[];
  /** Nothing loaded yet: a spinner, or the error with Try again. */
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Pull to refresh (none offline). */
  refreshing?: boolean;
  onRefresh?: () => void;
  onEndReached?: () => void;
  loadingMore?: boolean;
  /** With no filters on and nothing to show. */
  emptyText?: string;
}

type Row = { type: 'bar' } | { type: 'empty' } | { type: 'load' } | { type: 'cards'; cards: IPosterCard[]; first: boolean };

const PAD = 32;
const MIN_CARD = 148;
const COL_GAP = 16;
const ROW_GAP = 24;

/** CSS grid `repeat(auto-fill, minmax(148px, 1fr))` for a given width. */
const gridOf = (width: number) => {
  const avail = width - PAD * 2;
  const cols = Math.max(1, Math.floor((avail + COL_GAP) / (MIN_CARD + COL_GAP)));
  return { cols, itemWidth: Math.floor((avail - COL_GAP * (cols - 1)) / cols) };
};

/**
 * The Movies / TV tab: title and count, the pinned filter bar (status, facet chips, Clear all,
 * sort) and the poster grid. Filters live in LibraryStateProvider; the caller loads the cards.
 */
export const LibraryView = (props: ILibraryViewProps) => {
  const { kind, title, countText, cards, facets, loading, error, onRetry, refreshing, onRefresh, onEndReached, loadingMore, emptyText } = props;
  const [filters, setFilters] = useLibraryFilters(kind);
  const { width } = useWindowDimensions();
  const [sheet, setSheet] = useState<FacetKey | 'sort' | null>(null);
  const { cols, itemWidth } = gridOf(width);

  const rows: Row[] = [{ type: 'bar' }];
  if (loading) rows.push({ type: 'load' });
  else if (!cards.length) rows.push({ type: 'empty' });
  for (let i = 0; i < cards.length; i += cols) rows.push({ type: 'cards', cards: cards.slice(i, i + cols), first: i === 0 });

  const sortDef = SORTS[kind].find(([key]) => key === filters.sort) || SORTS[kind][0];
  const sortLabel = `${sortDef[1]} · ${SORT_DIRS[sortDef[0]][filters.dir === 1 ? 0 : 1]}`;
  const clear = () => setFilters(FILTERS_CLEARED);
  const active = filtersActive(filters);
  const openFacet = facets.find((facet) => facet.key === sheet) || null;

  const renderBar = () => (
    <View style={styles.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.barScroll} contentContainerStyle={styles.barInner}>
        <View style={styles.segments}>
          {STATUS_OPTIONS.map(([key, label]) => {
            const on = filters.status === key;
            return (
              <Pressable
                key={key}
                onPress={() => setFilters({ status: key })}
                style={[styles.segment, on && { backgroundColor: colors.accent }]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.segmentText, { color: on ? colors.onAccent : colors.text2 }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {facets.map((facet) => {
          const selected = filters[facet.key];
          const on = selected.length > 0;
          const single = on && selected.length === 1 ? facet.options.find((option) => option.value === selected[0])?.label || selected[0] : '';
          return (
            <Pressable
              key={facet.key}
              onPress={() => setSheet(facet.key)}
              style={[styles.chip, on ? styles.chipOn : null]}
              accessibilityRole="button"
            >
              <Text style={[styles.chipText, on && { color: colors.accent }]}>
                {on ? (selected.length === 1 ? single : `${facet.label} · ${selected.length}`) : facet.label}
              </Text>
              <Text style={[styles.caret, on && { color: colors.accent }]}>▾</Text>
            </Pressable>
          );
        })}
        {active ? (
          <Pressable onPress={clear} style={styles.clearAll} accessibilityRole="button">
            <Text style={styles.clearAllText}>Clear all</Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <Pressable
        onPress={() => setSheet('sort')}
        style={({ pressed }) => [styles.sort, pressed && { backgroundColor: colors.surface1 }]}
        accessibilityRole="button"
        accessibilityLabel={`Sort: ${sortLabel}`}
      >
        <SortIcon />
        <Text style={styles.sortText}>{sortLabel}</Text>
      </Pressable>
    </View>
  );

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'bar') return renderBar();
    if (item.type === 'load') return <LoadState error={error} onRetry={onRetry} />;
    if (item.type === 'empty') {
      return (
        <View style={styles.emptyWrap}>
          <EmptyBox style={styles.empty}>
            <Text style={styles.emptyText}>{active ? 'Nothing matches these filters.' : emptyText || `No ${kind === 'movie' ? 'movies' : 'shows'} in your library yet.`}</Text>
            {active ? (
              <Pressable onPress={clear} style={styles.emptyClear} accessibilityRole="button">
                <Text style={styles.emptyClearText}>Clear all</Text>
              </Pressable>
            ) : null}
          </EmptyBox>
        </View>
      );
    }
    return (
      <View style={[styles.cardRow, { marginTop: item.first ? 20 : ROW_GAP }]}>
        {item.cards.map((card) => <PosterCard key={card.key} card={card} width={itemWidth} />)}
      </View>
    );
  };

  return (
    <>
      <FlatList
        style={styles.screen}
        data={rows}
        keyExtractor={(row, index) => (row.type === 'cards' ? `r${index}:${row.cards[0].key}` : row.type)}
        renderItem={renderRow}
        stickyHeaderIndices={[1]}
        ListHeaderComponent={(
          <View style={styles.head}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.count}>{countText}</Text>
            <AvatarMenu style={styles.avatar} />
          </View>
        )}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.accent} style={styles.more} /> : undefined}
        contentContainerStyle={styles.content}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.6}
        refreshControl={onRefresh ? (
          <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.surface2} />
        ) : undefined}
        initialNumToRender={6}
        windowSize={7}
      />

      <ListSheet
        visible={!!openFacet}
        title={openFacet?.label || ''}
        rows={(openFacet?.options || []).map((option) => {
          const key = openFacet?.key as FacetKey;
          const selected = filters[key];
          const on = selected.includes(option.value);
          return {
            key: option.value,
            label: option.label,
            right: String(option.n),
            check: true,
            on,
            dim: !option.n && !on,
            onPress: () => setFilters({ [key]: on ? selected.filter((value) => value !== option.value) : [...selected, option.value] }),
          };
        })}
        onClear={openFacet && filters[openFacet.key].length ? () => setFilters({ [openFacet.key]: [] }) : undefined}
        onClose={() => setSheet(null)}
      />
      <ListSheet
        visible={sheet === 'sort'}
        title="Sort"
        sub="Tap again to reverse"
        rows={SORTS[kind].map(([key, label, def]) => {
          const on = key === filters.sort;
          return {
            key,
            label,
            radio: true,
            on,
            right: on ? SORT_DIRS[key][filters.dir === 1 ? 0 : 1].toUpperCase() : '',
            onPress: () => setFilters(on ? { dir: filters.dir === 1 ? -1 : 1 } : { sort: key, dir: def }),
          };
        })}
        onClose={() => setSheet(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingBottom: 36 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 12, paddingRight: 24, paddingBottom: 8, paddingLeft: PAD },
  title: { fontFamily: fonts.display, fontSize: 36, letterSpacing: -0.72, color: colors.text1 },
  count: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3, marginTop: 8 },
  avatar: { marginLeft: 'auto' },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: PAD,
    backgroundColor: '#0B0B0Df0', borderBottomWidth: 1, borderBottomColor: colors.surface2,
  },
  barScroll: { flex: 1, minWidth: 0 },
  barInner: { alignItems: 'center', gap: 8 },
  segments: {
    flexDirection: 'row', gap: 2, padding: 3, borderRadius: 10, backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.line,
  },
  segment: { height: 36, paddingHorizontal: 14, borderRadius: 7, justifyContent: 'center' },
  segmentText: { fontFamily: fonts.uiMedium, fontSize: 14 },
  chip: {
    height: 44, paddingHorizontal: 14, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderColor: colors.line,
  },
  chipOn: { backgroundColor: colors.accentTintSoft, borderColor: '#E8BC5A66' },
  chipText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
  caret: { fontSize: 10, opacity: 0.7, color: colors.text1 },
  clearAll: { paddingVertical: 12, paddingHorizontal: 6 },
  clearAllText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.accent },
  sort: {
    height: 44, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.line,
    flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  sortText: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
  cardRow: { flexDirection: 'row', gap: COL_GAP, paddingHorizontal: PAD },
  emptyWrap: { paddingTop: 20, paddingHorizontal: PAD },
  empty: { paddingVertical: 64, borderRadius: 12, gap: 12 },
  emptyText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center' },
  emptyClear: { padding: 8 },
  emptyClearText: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.accent },
  more: { marginTop: 24 },
});
