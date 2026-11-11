import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useSession } from '@/lib/session';
import { colors, fonts } from '@/theme';

interface IPosterProps {
  /** Server-relative image URL. */
  url: string | null | undefined;
  title: string;
  sub?: string;
  /** 2:3 poster or 16:9 still / backdrop. */
  shape?: 'poster' | 'wide';
  width: number;
  /** 0..1: a bar along the bottom when started. */
  progress?: number;
  onPress?: () => void;
}

/** Artwork (with the Bearer token) and a caption; a plain tile with the title when there's no image. */
export const Poster = ({ url, title, sub, shape = 'poster', width, progress = 0, onPress }: IPosterProps) => {
  const { api } = useSession();
  const height = shape === 'poster' ? width * 1.5 : width * 0.5625;
  const uri = api?.imageUrl(url, Math.round(width * 2.5)) ?? null;
  return (
    <Pressable onPress={onPress} style={{ width }} accessibilityRole="button" accessibilityLabel={title}>
      <View style={[styles.frame, { width, height }]}>
        {uri && api ? (
          <Image
            source={{ uri, headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="disk"
            transition={150}
            recyclingKey={uri}
          />
        ) : (
          <Text style={styles.placeholder} numberOfLines={4}>{title}</Text>
        )}
        {progress > 0 ? (
          <View style={styles.track}><View style={[styles.fill, { width: `${Math.max(3, progress * 100)}%` }]} /></View>
        ) : null}
      </View>
      {title ? <Text style={styles.title} numberOfLines={1}>{title}</Text> : null}
      {sub ? <Text style={styles.sub} numberOfLines={1}>{sub}</Text> : null}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  frame: {
    borderRadius: 8, overflow: 'hidden', backgroundColor: colors.surface2,
    borderWidth: 1, borderColor: colors.outline, justifyContent: 'flex-end',
  },
  placeholder: { fontFamily: fonts.display, fontSize: 16, color: colors.text2, padding: 10 },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: '#00000080' },
  fill: { height: '100%', backgroundColor: colors.accent },
  title: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1, marginTop: 8 },
  sub: { fontFamily: fonts.ui, fontSize: 12, color: colors.text3, marginTop: 2 },
});
