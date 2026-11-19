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
  /** The title whose page this is (collection row): gold outline and a "Viewing" pill. */
  current?: boolean;
  /** Not in the library (collection row): greyed out with a dashed outline. */
  missing?: boolean;
  /** None: the card doesn't open anything. */
  onPress?: () => void;
}

/**
 * The design's 2:3 poster card: artwork (or its tone with the title), watched ✓, unwatched badge,
 * progress bar, then the title and a mono sub line.
 */
/** A poster grid's card width: CSS `repeat(auto-fill, minmax(min, 1fr))` inside the page's 32 px sides. */
export const posterGridWidth = (width: number, min: number, gap: number, pad = 32) => {
  const avail = width - pad * 2;
  const cols = Math.max(1, Math.floor((avail + gap) / (min + gap)));
  return Math.floor((avail - gap * (cols - 1)) / cols);
};

export const PosterCard = ({ card, width, titleSize = 16 }: { card: IPosterCard; width: number; titleSize?: number }) => {
  const showBadge = !card.watched && (card.badge || 0) > 0;
  return (
    <Pressable
      onPress={card.onPress}
      disabled={!card.onPress}
      style={({ pressed }) => [{ width }, card.missing && (pressed ? styles.missingPressed : styles.missing)]}
      accessibilityRole="button"
      accessibilityLabel={[card.title, card.current ? 'viewing' : '', card.missing ? 'not in library' : ''].filter(Boolean).join(', ')}
    >
      {({ pressed }) => (
        <>
          <Art
            url={card.url}
            width={width}
            tone={toneArt(hueFor(card.title), 0.36, 0.07)}
            radius={8}
            outline={!card.missing}
            style={[
              styles.art, { width, height: width * 1.5 },
              card.missing && styles.artMissing,
              pressed && { opacity: 0.8 },
            ]}
          >
            {card.url ? null : (
              <Text style={[styles.artTitle, { fontSize: titleSize, lineHeight: titleSize * 1.05 }]} numberOfLines={4}>{card.title}</Text>
            )}
            {card.current ? <View style={styles.viewing}><Text style={styles.viewingText}>Viewing</Text></View> : null}
            {card.watched ? (
              <View style={styles.check}><CheckGlyph size={12} /></View>
            ) : null}
            {showBadge ? (
              <View style={styles.badge}><Text style={styles.badgeText}>{card.badge}</Text></View>
            ) : null}
            {!card.watched && (card.progress || 0) > 0 ? <ArtProgress ratio={card.progress || 0} /> : null}
          </Art>
          {card.current ? <View pointerEvents="none" style={[styles.currentRing, { width: width + 4, height: width * 1.5 + 4 }]} /> : null}
          <Text style={[styles.title, card.current && { color: colors.accent }, card.missing && { color: colors.text3 }]} numberOfLines={1}>{card.title}</Text>
          {card.sub ? <Text style={styles.sub} numberOfLines={1}>{card.sub}</Text> : null}
        </>
      )}
    </Pressable>
  );
};

const BONE_WIDTHS = ['72%', '58%', '84%', '64%', '50%', '76%'] as const;

/** A poster card's place while its row loads: same size as PosterCard, so nothing moves after. */
export const PosterCardSkeleton = ({ width, index = 0 }: { width: number; index?: number }) => (
  <View style={{ width }} accessible={false}>
    <View style={[styles.bone, { width, height: width * 1.5, borderRadius: 8 }]} />
    {/* Text with the real lines' styles keeps their heights; the bone is its background. */}
    <Text style={[styles.title, styles.boneText, { width: BONE_WIDTHS[index % BONE_WIDTHS.length] }]}> </Text>
    <Text style={[styles.sub, styles.boneText, styles.boneQuiet, { width: '36%' }]}> </Text>
  </View>
);

const styles = StyleSheet.create({
  bone: { backgroundColor: colors.surface2 },
  boneText: { color: 'transparent', backgroundColor: colors.surface2, borderRadius: 4, overflow: 'hidden' },
  boneQuiet: { opacity: 0.6 },
  art: { justifyContent: 'flex-end', padding: 12 },
  artMissing: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#4A4943', filter: [{ grayscale: 1 }] },
  missing: { opacity: 0.55 },
  missingPressed: { opacity: 0.8 },
  currentRing: { position: 'absolute', top: -2, left: -2, borderRadius: 10, borderWidth: 2, borderColor: colors.accent },
  artTitle: { fontFamily: fonts.display, color: '#ffffffcc' },
  viewing: {
    position: 'absolute', top: 8, left: 8, height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: colors.accent,
    justifyContent: 'center',
  },
  viewingText: { fontFamily: fonts.uiSemi, fontSize: 11, color: colors.onAccent },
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
