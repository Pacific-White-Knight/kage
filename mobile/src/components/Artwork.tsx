import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { useSession } from '@/lib/session';
import { colors, toneFor } from '@/theme';

interface IArtworkProps {
  /** Server-relative image URL (e.g. album.coverUrl) or an absolute URL. */
  url: string | null | undefined;
  /** Rendered size in dp; the server returns an image scaled for it. */
  size: number;
  title: string;
  radius?: number;
}

/** Album artwork with the session's Bearer token; a tinted initial when there is no cover. */
export const Artwork = ({ url, size, title, radius = 6 }: IArtworkProps) => {
  const { api } = useSession();
  // Two pixels per dp is plenty on phones and keeps downloads small.
  const uri = api?.imageUrl(url, size * 2) ?? null;
  const frame = { width: size, height: size, borderRadius: radius };
  if (!uri || !api) {
    return (
      <View style={[styles.empty, frame, { backgroundColor: toneFor(title || '?') }]}>
        <Text style={[styles.initial, { fontSize: Math.max(14, size * 0.32) }]}>{(title || '?').slice(0, 1).toUpperCase()}</Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined }}
      style={[frame, styles.image]}
      contentFit="cover"
      cachePolicy="disk"
      transition={120}
      recyclingKey={uri}
      accessibilityLabel={title}
    />
  );
};

const styles = StyleSheet.create({
  empty: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: colors.text2, fontWeight: '700' },
  image: { backgroundColor: colors.surface2 },
});
