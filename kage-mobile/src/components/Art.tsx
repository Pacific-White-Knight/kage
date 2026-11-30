import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { ReactNode } from 'react';
import { PixelRatio, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { backdropCss, IToneArt } from '@/lib/art';
import { useOffline } from '@/lib/connectivity';
import { useOfflineIndex } from '@/lib/offline-store';
import { useSession } from '@/lib/session';
import { colors } from '@/theme';

/**
 * Server artwork for expo-image: sized for `width` dp on this screen, with the Bearer token header.
 * Offline, the copy a download saved (or none: the placeholder).
 */
export const useImageSource = (url: string | null | undefined, width: number) => {
  const { api } = useSession();
  const offline = useOffline();
  const local = useOfflineIndex().images;
  if (offline) return url && local[url] ? { uri: local[url] } : null;
  if (!url || !api) return null;
  // Another site's image (TMDB's poster for a film that isn't in the library): as is, and never
  // with the session token.
  if (/^https?:\/\//i.test(url) && !(api.baseUrl && url.startsWith(api.baseUrl))) return { uri: url };
  const uri = api.imageUrl(url, Math.round(width * Math.min(PixelRatio.get(), 3)));
  if (!uri) return null;
  return { uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined };
};

const UPPER = { top: '25%', left: '50%' } as const;

interface IArtProps {
  url: string | null | undefined;
  /** Laid-out width in dp (the image is fetched for this screen's density). */
  width: number;
  /** Placeholder under (and instead of) the image: a tone gradient or the radial backdrop hue. */
  tone?: IToneArt;
  backdropHue?: number;
  /** The design's 1px #ffffff1a inner outline. */
  outline?: boolean;
  radius?: number;
  /**
   * Which part of the image stays in view when it's cropped (expo-image `contentPosition`).
   * `upper`: a quarter of the way down, where a backdrop's faces usually are.
   */
  position?: 'center' | 'top' | 'upper';
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/** A frame with artwork, its placeholder gradient, an inner outline and overlays (children). */
export const Art = ({ url, width, tone, backdropHue, outline = true, radius = 0, position = 'center', style, children }: IArtProps) => {
  const source = useImageSource(url, width);
  return (
    <View
      style={[
        { borderRadius: radius, overflow: 'hidden', backgroundColor: colors.surface2 },
        backdropHue != null && !source ? { backgroundImage: backdropCss(backdropHue) } : null,
        style,
      ]}
    >
      {tone && !source ? (
        <LinearGradient colors={tone.colors} start={tone.start} end={tone.end} style={StyleSheet.absoluteFill} />
      ) : null}
      {source ? (
        <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition={position === 'upper' ? UPPER : position} cachePolicy="disk" transition={150} recyclingKey={source.uri} />
      ) : null}
      {children}
      {outline ? (
        <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', borderRadius: radius, borderWidth: 1, borderColor: colors.outline }]} />
      ) : null}
    </View>
  );
};
