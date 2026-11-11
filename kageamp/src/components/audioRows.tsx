import { IAudioCollection, IAudioPart } from '@media-ninja/shared';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Art, Eq, Pressy } from '@/components/ui';
import { audioProgressText } from '@/lib/audio';
import { useLibrary } from '@/lib/data';
import { clockText } from '@/lib/format';
import { usePlayer, useProgress } from '@/lib/player';
import { useUi } from '@/lib/ui';
import { colors, fonts } from '@/theme';

/** Square cover (the whole cover for tall book covers), progress along its bottom, title, progress line. */
export const AudioTile = memo(({ collection, onPress, width }: { collection: IAudioCollection; onPress: () => void; width?: number }) => {
  const player = usePlayer();
  const { offline, downloads } = useLibrary();
  const playing = player.source?.nav?.type === 'audio' && player.source.nav.id === collection.id;
  const downloaded = downloads.some((d) => d.key === `audio:${collection.id}` && d.state === 'done');
  const unavailable = offline && !downloaded;
  const { progress, duration } = collection;
  const done = duration ? Math.min(1, Math.max(0, 1 - progress.remaining / duration)) : 0;
  const sub = collection.author || collection.groupTitle;
  return (
    <Pressable onPress={onPress} style={[width ? { width } : { flex: 1, minWidth: 0 }, unavailable && { opacity: 0.35 }]}>
      <Art url={collection.coverUrl} size={width} title={collection.title} seed={collection.id} caption fit="contain" captionSize={width && width < 140 ? 14 : 16}>
        {playing ? (
          <View style={styles.badge}>
            <Eq size={9} playing={player.isPlaying} />
            <Text style={styles.badgeText}>PLAYING</Text>
          </View>
        ) : progress.finished ? (
          <View style={styles.badge}><Text style={[styles.badgeText, { color: colors.accent }]}>✓ FINISHED</Text></View>
        ) : null}
        {progress.started && !progress.finished ? (
          <View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.max(3, done * 100)}%` }]} /></View>
        ) : null}
      </Art>
      <Text style={styles.title} numberOfLines={1}>{collection.title}</Text>
      <View style={styles.subRow}>
        {downloaded ? <Icon name="downloaded" size={12} /> : null}
        <Text style={[styles.sub, { flex: 1 }]} numberOfLines={1}>{sub || audioProgressText(collection)}</Text>
      </View>
      {sub ? <Text style={styles.meta} numberOfLines={1}>{audioProgressText(collection)}</Text> : null}
    </Pressable>
  );
});
AudioTile.displayName = 'AudioTile';

const partMeta = (part: IAudioPart) => {
  const bits: string[] = [];
  if (part.airDate) {
    const date = new Date(`${part.airDate}T00:00:00`);
    bits.push(Number.isNaN(date.getTime()) ? part.airDate : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }));
  }
  if (part.episodeNumber != null) bits.push(`Episode ${part.episodeNumber}`);
  return bits.join(' · ');
};

/** One part: number (equalizer when playing), title, date / episode, progress, played check, length. */
export const PartRow = memo(({ part, index, current, downloaded, onPress, onPlayed }: {
  part: IAudioPart;
  index: number;
  current: boolean;
  downloaded: boolean;
  onPress: () => void;
  onPlayed: (watched: boolean) => void;
}) => {
  const player = usePlayer();
  const { offline } = useLibrary();
  const { flash } = useUi();
  const live = useProgress();
  const watched = !!part.playback?.watched;
  const length = part.duration || 0;
  const at = current ? live.positionMs / 1000 : part.playback && !watched ? part.playback.positionSeconds : 0;
  const started = !watched && at >= 5 && length > 0;
  const meta = partMeta(part);
  const unavailable = offline && !downloaded;
  return (
    <Pressy onPress={unavailable ? () => flash('Not downloaded') : onPress} style={[styles.row, unavailable && { opacity: 0.35 }]} activeBg={colors.surface1}>
      <View style={styles.num}>
        {current ? <Eq size={14} playing={player.isPlaying} /> : <Text style={styles.numText}>{index + 1}</Text>}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={[styles.partTitle, current && { color: colors.accent }, watched && !current && { color: colors.text3 }]} numberOfLines={2}>{part.title}</Text>
        {meta ? <Text style={styles.sub} numberOfLines={1}>{meta}</Text> : null}
        {started ? (
          <View style={styles.partBar}><View style={[styles.barFill, { width: `${Math.min(100, (at / length) * 100)}%` }]} /></View>
        ) : null}
      </View>
      <Pressable onPress={() => onPlayed(!watched)} hitSlop={6} style={styles.check} accessibilityLabel={watched ? 'Mark as unplayed' : 'Mark as played'}>
        <Icon name="check" size={18} color={watched ? colors.accent : colors.muted} strokeWidth={2.2} />
      </Pressable>
      <Text style={styles.duration}>{started ? `-${clockText((length - at) * 1000)}` : length ? clockText(length * 1000) : ''}</Text>
    </Pressy>
  );
});
PartRow.displayName = 'PartRow';

const styles = StyleSheet.create({
  badge: {
    position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 6, height: 20, borderRadius: 4, backgroundColor: '#0b0b0dcc',
  },
  badgeText: { fontFamily: fonts.mono, fontSize: 9, letterSpacing: 0.6, color: colors.accent },
  barTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: '#00000080' },
  barFill: { height: '100%', backgroundColor: colors.accent },
  title: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1, marginTop: 8 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  sub: { fontFamily: fonts.ui, fontSize: 12, color: colors.text3 },
  meta: { fontFamily: fonts.mono, fontSize: 10, color: colors.text3, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  num: { width: 28, alignItems: 'center' },
  numText: { fontFamily: fonts.mono, fontSize: 13, color: colors.text3 },
  partTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  partBar: { height: 3, borderRadius: 2, overflow: 'hidden', backgroundColor: colors.surface3, maxWidth: 220, marginTop: 2 },
  check: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  duration: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3, minWidth: 54, textAlign: 'right' },
});
