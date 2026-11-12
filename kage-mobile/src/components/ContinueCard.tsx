import type { IHistoryItem } from '@media-ninja/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { toneArt } from '@/lib/art';
import { hueFor } from '@/lib/tone';
import { continueMeta, ratioOf } from '@/lib/video';
import { colors, fonts } from '@/theme';

import { Art } from './Art';
import { KebabIcon, PlayGlyph } from './icons';
import { ArtProgress } from './ui';

export const CONTINUE_CARD_WIDTH = 300;

/** Continue watching: a 16:9 still with ▶ and progress, the title, meta and a ⋮ menu button. */
export const ContinueCard = ({ item, onPlay, onOpen, onMore }: {
  item: IHistoryItem;
  onPlay: () => void;
  onOpen: () => void;
  onMore: () => void;
}) => (
  <View style={styles.card}>
    <Pressable onPress={onPlay} accessibilityRole="button" accessibilityLabel={`Play ${item.title}`}>
      {({ pressed }) => (
        <Art
          url={item.stillUrl || item.backdropUrl || item.posterUrl}
          width={CONTINUE_CARD_WIDTH}
          tone={toneArt(hueFor(item.title), 0.3, 0.05)}
          radius={10}
          style={[styles.art, pressed && { opacity: 0.8 }]}
        >
          <View style={styles.center}>
            <View style={styles.play}><PlayGlyph size={15} /></View>
          </View>
          <ArtProgress ratio={ratioOf(item.playback)} />
        </Art>
      )}
    </Pressable>
    <View style={styles.below}>
      <Pressable onPress={onOpen} style={styles.text} accessibilityRole="button">
        <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
        <Text style={styles.meta} numberOfLines={1}>{continueMeta(item)}</Text>
      </Pressable>
      <Pressable
        onPress={onMore}
        style={({ pressed }) => [styles.more, pressed && { backgroundColor: colors.surface2 }]}
        accessibilityRole="button"
        accessibilityLabel="More"
      >
        <KebabIcon />
      </Pressable>
    </View>
  </View>
);

const styles = StyleSheet.create({
  card: { width: CONTINUE_CARD_WIDTH },
  art: { width: CONTINUE_CARD_WIDTH, aspectRatio: 16 / 9 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  play: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#0B0B0Daa', alignItems: 'center', justifyContent: 'center', paddingLeft: 2 },
  below: { flexDirection: 'row', alignItems: 'flex-start', gap: 4, marginTop: 10 },
  text: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  meta: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, marginTop: 3 },
  more: { width: 44, height: 44, marginTop: -8, marginRight: -10, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
