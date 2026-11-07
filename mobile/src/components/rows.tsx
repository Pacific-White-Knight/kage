import { IAlbumCard, IMusicArtist, IMusicTrack } from '@media-ninja/shared';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Art, Avatar, Eq, Pressy } from '@/components/ui';
import { clockText, plural } from '@/lib/format';
import { useLikes } from '@/lib/library';
import { usePlayer } from '@/lib/player';
import { useUi } from '@/lib/ui';
import { colors, fonts } from '@/theme';

// ---------- track row ----------

interface ITrackRowProps {
  track: IMusicTrack;
  onPress: () => void;
  /** Album pages show the track number; everything else shows the cover. */
  number?: number | null;
  /** Second line; '' hides it, undefined shows the artist. */
  sub?: string;
  showDuration?: boolean;
}

/** The design's track row: number or art, title (gold + equalizer when playing), heart, duration, ⋮. */
export const TrackRow = memo(({ track, onPress, number, sub, showDuration = false }: ITrackRowProps) => {
  const player = usePlayer();
  const { liked } = useLikes();
  const { openSheet } = useUi();
  const current = player.track?.id === track.id;
  const subText = sub === undefined ? track.artistName : sub;
  const numbered = number !== undefined;
  return (
    <Pressy onPress={onPress} style={[styles.trackRow, numbered && { minHeight: 56 }]} activeBg={colors.surface1}>
      {numbered ? (
        <View style={styles.num}>
          {current ? <Eq size={14} playing={player.isPlaying} /> : <Text style={styles.numText}>{number ?? '–'}</Text>}
        </View>
      ) : (
        <Art url={track.coverUrl} size={44} radius={4} title={track.albumTitle} seed={track.albumId}>
          {current ? <View style={styles.artEq}><Eq size={14} playing={player.isPlaying} /></View> : null}
        </Art>
      )}
      <View style={styles.trackText}>
        <Text style={[styles.trackTitle, current && { color: colors.accent }]} numberOfLines={1}>{track.title}</Text>
        {subText ? <Text style={styles.trackSub} numberOfLines={1}>{subText}</Text> : null}
      </View>
      {liked.has(track.id) ? <Icon name="heart" size={14} color={colors.accent} filled /> : null}
      {showDuration ? <Text style={styles.duration}>{clockText((track.duration ?? 0) * 1000)}</Text> : null}
      <Pressable
        onPress={() => openSheet({ kind: 'actions', target: { kind: 'track', track } })}
        hitSlop={6}
        style={styles.more}
        accessibilityLabel="More"
      >
        <Icon name="more" size={18} color={colors.text3} />
      </Pressable>
    </Pressy>
  );
});
TrackRow.displayName = 'TrackRow';

// ---------- album tiles ----------

interface IAlbumTileProps {
  album: IAlbumCard;
  onPress: () => void;
  /** Fixed width (rows) or fill the grid cell. */
  width?: number;
  sub?: string;
  caption?: boolean;
}

/** Square cover with title and subtitle under it; PLAYING badge when it's the source. */
export const AlbumTile = memo(({ album, onPress, width, sub, caption = true }: IAlbumTileProps) => {
  const player = usePlayer();
  const playing = player.source?.nav?.type === 'album' && player.source.nav.id === album.id;
  return (
    <Pressable onPress={onPress} style={width ? { width } : { flex: 1, minWidth: 0 }}>
      <Art url={album.coverUrl} size={width} title={album.title} seed={album.id} caption={caption} captionSize={width && width < 140 ? 14 : 16}>
        {playing ? (
          <View style={styles.badge}>
            <Eq size={9} playing={player.isPlaying} />
            <Text style={styles.badgeText}>PLAYING</Text>
          </View>
        ) : null}
      </Art>
      <Text style={styles.tileTitle} numberOfLines={1}>{album.title}</Text>
      <Text style={styles.tileSub} numberOfLines={1}>{sub ?? album.artistName}</Text>
    </Pressable>
  );
});
AlbumTile.displayName = 'AlbumTile';

/** List-layout album row (60dp art). */
export const AlbumRow = memo(({ album, onPress }: { album: IAlbumCard; onPress: () => void }) => {
  const player = usePlayer();
  const playing = player.source?.nav?.type === 'album' && player.source.nav.id === album.id;
  return (
    <Pressy onPress={onPress} style={styles.listRow}>
      <Art url={album.coverUrl} size={60} radius={6} title={album.title} seed={album.id}>
        {playing ? <View style={styles.artEq}><Eq size={14} playing={player.isPlaying} /></View> : null}
      </Art>
      <View style={styles.trackText}>
        <Text style={[styles.rowTitle, playing && { color: colors.accent }]} numberOfLines={1}>{album.title}</Text>
        <Text style={styles.rowSub} numberOfLines={1}>{[album.artistName, album.year].filter(Boolean).join(' · ')}</Text>
      </View>
    </Pressy>
  );
});
AlbumRow.displayName = 'AlbumRow';

// ---------- artist row ----------

export const artistSub = (artist: Pick<IMusicArtist, 'genre' | 'albumCount'>) =>
  [artist.genre, plural(artist.albumCount, 'album')].filter(Boolean).join(' · ');

export const ArtistRow = memo(({ artist, onPress, compact = false }: { artist: IMusicArtist; onPress: () => void; compact?: boolean }) => (
  <Pressy onPress={onPress} style={[styles.listRow, { gap: 14 }, compact && { minHeight: 64 }]}>
    <Avatar name={artist.name} id={artist.id} size={compact ? 48 : 56} fontSize={compact ? 16 : 18} />
    <View style={styles.trackText}>
      <Text style={[styles.rowTitle, { fontSize: compact ? 15 : 16 }]} numberOfLines={1}>{artist.name}</Text>
      <Text style={styles.rowSub} numberOfLines={1}>{compact ? artist.genre || plural(artist.albumCount, 'album') : artistSub(artist)}</Text>
    </View>
    {compact ? null : <Icon name="chevronRight" size={16} color={colors.text3} />}
  </Pressy>
));
ArtistRow.displayName = 'ArtistRow';

const styles = StyleSheet.create({
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 6,
    paddingLeft: 12,
    borderRadius: 8,
  },
  num: { width: 20, alignItems: 'center', justifyContent: 'center' },
  numText: { fontFamily: fonts.mono, fontSize: 13, color: colors.text3 },
  artEq: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0B0B0D66' },
  trackText: { flex: 1, minWidth: 0, gap: 2 },
  trackTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  trackSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  duration: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3 },
  more: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 8,
    left: 8,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 4,
    backgroundColor: '#0B0B0Dcc',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  badgeText: { fontFamily: fonts.mono, fontSize: 9, letterSpacing: 0.5, color: colors.accent },
  tileTitle: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1, marginTop: 8 },
  tileSub: { fontFamily: fonts.ui, fontSize: 12, color: colors.text3, marginTop: 2 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8 },
  rowTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  rowSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
});
