import { Pressable, StyleSheet, Text, View } from 'react-native';

import { toneArt } from '@/lib/art';
import { hueFor } from '@/lib/tone';
import { colors, fonts } from '@/theme';

import { Art } from './Art';
import { CheckGlyph } from './icons';
import { ArtProgress } from './ui';

export interface IPosterCard {
  key: string;
  title: string;
  sub: string;
  url: string | null | undefined;
  watched?: boolean;
  /** 0..1, shown when started. */
  progress?: number;
  /** Gold count badge (unwatched episodes). */
  badge?: number;
  onPress: () => void;
}

/**
 * The design's 2:3 poster card: artwork (or its tone with the title), watched ✓, unwatched badge,
 * progress bar, then the title and a mono sub line.
 */
export const PosterCard = ({ card, width, titleSize = 16 }: { card: IPosterCard; width: number; titleSize?: number }) => {
  const showBadge = !card.watched && (card.badge || 0) > 0;
  return (
    <Pressable onPress={card.onPress} style={{ width }} accessibilityRole="button" accessibilityLabel={card.title}>
      {({ pressed }) => (
        <>
          <Art
            url={card.url}
            width={width}
            tone={toneArt(hueFor(card.title), 0.36, 0.07)}
            radius={8}
            style={[styles.art, { width, height: width * 1.5 }, pressed && { opacity: 0.8 }]}
          >
            {card.url ? null : (
              <Text style={[styles.artTitle, { fontSize: titleSize, lineHeight: titleSize * 1.05 }]} numberOfLines={4}>{card.title}</Text>
            )}
            {card.watched ? (
              <View style={styles.check}><CheckGlyph size={12} /></View>
            ) : null}
            {showBadge ? (
              <View style={styles.badge}><Text style={styles.badgeText}>{card.badge}</Text></View>
            ) : null}
            {!card.watched && (card.progress || 0) > 0 ? <ArtProgress ratio={card.progress || 0} /> : null}
          </Art>
          <Text style={styles.title} numberOfLines={1}>{card.title}</Text>
          {card.sub ? <Text style={styles.sub} numberOfLines={1}>{card.sub}</Text> : null}
        </>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  art: { justifyContent: 'flex-end', padding: 12 },
  artTitle: { fontFamily: fonts.display, color: '#ffffffcc' },
  check: {
    position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.bg,
    alignItems: 'center', justifyContent: 'center',
  },
  badge: {
    position: 'absolute', top: 8, right: 8, minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { fontFamily: fonts.monoMedium, fontSize: 11, color: colors.onAccent },
  title: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1, marginTop: 10 },
  sub: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, marginTop: 2 },
});
