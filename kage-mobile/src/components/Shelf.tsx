import { ReactElement } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '@/theme';

/** A titled horizontal row (Continue watching, Recently added). Hidden when empty. */
export function Shelf<T>({ title, items, keyOf, render }: {
  title: string;
  items: T[];
  keyOf: (item: T) => string;
  render: (item: T) => ReactElement;
}) {
  if (!items.length) return null;
  return (
    <View style={styles.shelf}>
      <Text style={styles.title}>{title}</Text>
      <FlatList
        horizontal
        data={items}
        keyExtractor={keyOf}
        renderItem={({ item }) => render(item)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  shelf: { gap: 12, marginTop: 24 },
  title: { fontFamily: fonts.displayMedium, fontSize: 21, color: colors.text1, paddingHorizontal: 20 },
  row: { paddingHorizontal: 20, gap: 12 },
});
