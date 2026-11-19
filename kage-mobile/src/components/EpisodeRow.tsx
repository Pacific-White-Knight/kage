import type { IEpisode } from '@media-ninja/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { toneArt } from '@/lib/art';
import type { IEnqueue } from '@/lib/downloads';
import { fileBadges, inProgress, ratioOf } from '@/lib/video';
import { colors, fonts } from '@/theme';

import { Art } from './Art';
import { DownloadButton } from './DownloadButton';
import { CheckGlyph, PlayGlyph } from './icons';
import { ArtProgress } from './ui';

/**
 * One episode: still (▶, progress bar), number and title, duration, quality badges, UP NEXT, a
 * two-line synopsis, then the download and watched buttons. The row opens the episode page; the
 * still's ▶ plays it (as on web). Dimmed when it can't play (no file, or offline and not on this
 * tablet).
 */
export const EpisodeRow = ({ episode, hue, isNext, stillWidth, dim, download, onOpen, onPlay, onToggle }: {
  episode: IEpisode;
  hue: number;
  isNext: boolean;
  stillWidth: number;
  dim?: boolean;
  /** The episode's first file as a download. */
  download: IEnqueue | null;
  onOpen: () => void;
  onPlay: () => void;
  onToggle: () => void;
}) => {
  const watched = episode.playback.watched;
  const file = episode.files[0];
  const minutes = file?.duration ? Math.max(1, Math.round(file.duration / 60)) : 0;
  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        { gap: stillWidth < 200 ? 12 : 16 },
        isNext && { backgroundColor: colors.surface1 },
        pressed && { backgroundColor: colors.surface1 },
        (!file || dim) && { opacity: 0.4 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Episode ${episode.episodeNumber}, ${episode.title}`}
    >
      <Art
        url={episode.stillUrl}
        width={stillWidth}
        tone={toneArt(hue + episode.episodeNumber * 9, 0.3, 0.05)}
        radius={8}
        style={{ width: stillWidth, aspectRatio: 16 / 9 }}
      >
        {file && !dim ? (
          <View style={styles.center}>
            <Pressable
              onPress={onPlay}
              hitSlop={12}
              style={({ pressed }) => [styles.play, (isNext || pressed) && styles.playOn]}
              accessibilityRole="button"
              accessibilityLabel={`Play episode ${episode.episodeNumber}`}
            >
              <PlayGlyph size={13} color={isNext ? colors.onAccent : undefined} />
            </Pressable>
          </View>
        ) : null}
        {inProgress(episode.playback) ? <ArtProgress ratio={ratioOf(episode.playback)} /> : null}
      </Art>
      <View style={styles.text}>
        <Text style={[styles.title, watched && { color: colors.text2 }]}>{episode.episodeNumber}. {episode.title}</Text>
        <View style={styles.badges}>
          <Text style={styles.duration}>{file ? (minutes ? `${minutes}m` : '') : 'Not in your library'}</Text>
          {fileBadges(file).map((label) => <Text key={label} style={styles.badge}>{label}</Text>)}
          {isNext ? <Text style={styles.next}>UP NEXT</Text> : null}
        </View>
        {episode.overview ? <Text style={styles.synopsis} numberOfLines={2}>{episode.overview}</Text> : null}
      </View>
      <DownloadButton variant="row" request={download} />
      <Pressable
        onPress={onToggle}
        style={[styles.round, styles.toggle, { borderColor: watched ? '#3DD68C66' : colors.line }]}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: watched }}
        accessibilityLabel="Watched"
      >
        <CheckGlyph size={15} color={watched ? colors.green : colors.text4} width={2.4} />
      </Pressable>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', padding: 12, marginHorizontal: -12, borderRadius: 12 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#0B0B0Daa', alignItems: 'center', justifyContent: 'center', paddingLeft: 2 },
  playOn: { backgroundColor: colors.accent },
  text: { flex: 1, minWidth: 0, gap: 6, paddingTop: 2 },
  title: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 21, color: colors.text1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  duration: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3, marginRight: 2 },
  badge: {
    fontFamily: fonts.monoMedium, fontSize: 10, color: colors.text2, borderWidth: 1, borderColor: colors.line, borderRadius: 4,
    paddingVertical: 1, paddingHorizontal: 6,
  },
  next: {
    fontFamily: fonts.monoMedium, fontSize: 10, color: colors.onAccent, backgroundColor: colors.accent, borderRadius: 4, overflow: 'hidden',
    paddingVertical: 2, paddingHorizontal: 6,
  },
  synopsis: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text2 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  toggle: { borderWidth: 1.5 },
});
