import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';

import { Art } from './Art';

/** Backdrops are 16:9 (TMDB's). */
export const BACKDROP_RATIO = 9 / 16;
/** The share of the header the backdrop covers, and how far into it its left fade runs. */
const SIDE = 0.7;
const FADE = 0.35;

/** Whether a `width` × `height` header is wider than 16:9, so a full-width backdrop would be cropped to its top half. */
export const heroIsWide = (width: number, height: number) => height > 0 && height < width * BACKDROP_RATIO;

/**
 * A backdrop for a header wider than 16:9 (Home's Continue watching hero, a detail page on a
 * landscape tablet), like the desktop's Continue watching hero. Stretched full width, it would show
 * only the top half of the picture, zoomed in. Instead it fills the header's height on the right
 * 70% (never narrower than its own 16:9, so it isn't zoomed), anchored a quarter down where faces
 * usually are, and its left edge fades out under the header's text.
 */
export const HeroBackdrop = ({ url, width, height, hue }: { url: string | null | undefined; width: number; height: number; hue: number }) => {
  const boxWidth = Math.min(width, Math.round(Math.max(width * SIDE, height / BACKDROP_RATIO)));
  return (
    <View style={[styles.box, { width: boxWidth, height }]}>
      <Art url={url} width={boxWidth} backdropHue={hue} outline={false} position="upper" style={StyleSheet.absoluteFill} />
      <LinearGradient
        colors={['#0B0B0D', '#0B0B0D00']}
        locations={[0, FADE]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  box: { position: 'absolute', top: 0, right: 0, backgroundColor: colors.bg },
});
