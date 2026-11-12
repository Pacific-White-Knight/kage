import { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { colors, fonts } from '@/theme';

import { Portal } from './Portal';

/**
 * The design's bottom sheet (KageMobile.dc.html `listSheet`): filters, sort, ⋮ menus, versions,
 * the avatar menu and the player's audio / quality / episode lists. Declarative: render it with
 * `visible`, and its rows follow the caller's state.
 */
export type SheetRow =
  | { kind: 'header'; label: string }
  | {
    kind?: 'item';
    key?: string;
    label: string;
    sub?: string;
    /** Right-aligned mono text (a count, a size, "NEWEST"). */
    right?: string;
    /** Checkbox row (filters). */
    check?: boolean;
    /** Radio row (sort, versions, audio): gold label and ✓ when on. */
    radio?: boolean;
    on?: boolean;
    danger?: boolean;
    /** Gold label: the sheet's main action (e.g. confirming a download). */
    accent?: boolean;
    /** Greyed (no matches, not on this tablet); still pressable. */
    dim?: boolean;
    onPress: () => void;
  };

interface IListSheetProps {
  visible: boolean;
  title: string;
  sub?: string;
  rows: SheetRow[];
  onClose: () => void;
  /** Shows "Clear" next to Done. */
  onClear?: () => void;
}

const ACCENT = colors.accent;

const Check = ({ color = '#1A1200', size = 13, width = 3 }: { color?: string; size?: number; width?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ListSheet = ({ visible, title, sub, rows, onClose, onClear }: IListSheetProps) => {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [anim] = useState(() => new Animated.Value(0));
  // The latest onClose, so a caller re-rendering (the player, twice a second) doesn't replay the open animation.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    if (!visible) return;
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 250, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: true }).start();
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => sub.remove();
  }, [visible, anim]);

  if (!visible) return null;
  const sheetWidth = Math.min(600, width);
  return (
    <Portal>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim }]}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: '#000000a6' }]} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View
        style={[
          styles.sheet,
          {
            width: sheetWidth,
            left: (width - sheetWidth) / 2,
            maxHeight: Math.round(height * 0.75),
            paddingBottom: 20 + insets.bottom,
            opacity: anim,
            transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
          },
        ]}
      >
        <View style={styles.handleRow}><View style={styles.handle} /></View>
        <View style={styles.head}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            {sub ? <Text style={styles.sub} numberOfLines={1}>{sub}</Text> : null}
          </View>
          {onClear ? <Pressable onPress={onClear} hitSlop={6}><Text style={styles.clear}>Clear</Text></Pressable> : null}
          <Pressable onPress={onClose} hitSlop={6}><Text style={styles.done}>Done</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {rows.map((row, index) => {
            if (row.kind === 'header') return <Text key={`h${index}`} style={styles.header}>{row.label.toUpperCase()}</Text>;
            const on = Boolean(row.on);
            const color = row.danger ? colors.danger : row.dim ? '#4A4943' : (row.radio && on) || row.accent ? ACCENT : colors.text1;
            return (
              <Pressable
                key={row.key ?? `${index}:${row.label}`}
                onPress={row.onPress}
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface2 }]}
                accessibilityRole={row.check ? 'checkbox' : row.radio ? 'radio' : 'button'}
                accessibilityState={row.check || row.radio ? { checked: on } : undefined}
              >
                {row.check ? (
                  <View style={[styles.box, { borderColor: on ? ACCENT : '#4A4943', backgroundColor: on ? ACCENT : 'transparent' }]}>
                    {on ? <Check /> : null}
                  </View>
                ) : null}
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Text style={[styles.label, { color }]}>{row.label}</Text>
                  {row.sub ? <Text style={styles.rowSub}>{row.sub}</Text> : null}
                </View>
                {row.right ? <Text style={styles.right}>{row.right}</Text> : null}
                {row.radio && on ? <Check color={ACCENT} size={18} width={2.4} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </Animated.View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute', bottom: 0, backgroundColor: '#141417', borderWidth: 1, borderBottomWidth: 0, borderColor: '#2E2E36',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
  },
  handleRow: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: '#2E2E36' },
  head: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 4, paddingRight: 12, paddingBottom: 12, paddingLeft: 24,
    borderBottomWidth: 1, borderBottomColor: '#2E2E36',
  },
  title: { fontFamily: fonts.display, fontSize: 22, color: colors.text1 },
  sub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  clear: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text2, paddingVertical: 10, paddingHorizontal: 8 },
  done: { fontFamily: fonts.uiSemi, fontSize: 15, color: ACCENT, paddingVertical: 10, paddingHorizontal: 8 },
  list: { paddingVertical: 6, paddingHorizontal: 8 },
  header: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.9, color: colors.text3, paddingTop: 14, paddingHorizontal: 16, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 10 },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.uiMedium, fontSize: 16 },
  rowSub: { fontFamily: fonts.mono, fontSize: 11, lineHeight: 16, color: colors.text2 },
  right: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3 },
});
