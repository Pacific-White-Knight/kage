import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { DetailLoading, DetailPage } from '@/components/DetailPage';
import { Icon } from '@/components/Icon';
import { TrackRow } from '@/components/rows';
import { ToneBox } from '@/components/ui';
import { lengthText, plural } from '@/lib/format';
import { useLibrary, usePlaylistDetail } from '@/lib/data';
import { useDownloadButton } from '@/lib/downloads';
import { IPlaySource, trackItem, usePlayer } from '@/lib/player';
import { hueFor } from '@/lib/tone';
import { useRadio } from '@/lib/radio';
import { useUi } from '@/lib/ui';
import { colors, fonts } from '@/theme';

export default function PlaylistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const player = usePlayer();
  const { offline } = useLibrary();
  const { flash, openSheet } = useUi();
  const { data: playlist, error, refetch } = usePlaylistDetail(id);
  const radio = useRadio();
  const download = useDownloadButton('playlist', playlist?.id, playlist?.name ?? '', null);

  if (!playlist) return <DetailLoading error={error ? error.message : null} onRetry={() => void refetch()} />;

  const liked = playlist.kind === 'liked';
  const items = playlist.tracks.map(trackItem);
  const source: IPlaySource = { kind: 'Playlist', name: playlist.name, nav: { type: 'playlist', id: playlist.id } };
  const here = player.source?.nav?.type === 'playlist' && player.source.nav.id === playlist.id;

  return (
    <DetailPage
      art={(
        <ToneBox
          hue={liked ? 80 : hueFor(playlist.id)}
          l={liked ? 0.62 : 0.36}
          c={liked ? 0.12 : 0.08}
          style={styles.art}
        >
          {liked ? <View style={styles.heart}><Icon name="heart" size={64} color={colors.onAccent} filled /></View> : null}
          <Text style={styles.artText}>{playlist.name}</Text>
        </ToneBox>
      )}
      kicker="PLAYLIST"
      title={playlist.name}
      sub={playlist.description}
      meta={`${plural(playlist.trackCount, 'track')} · ${lengthText(playlist.durationSeconds)}`}
      playState={here ? (player.playWhenReady ? 'pause' : 'resume') : 'play'}
      onPlay={() => {
        if (here) player.toggle();
        else void player.playTracks(items, 0, source).then((ok) => { if (!ok) flash(offline ? 'Not downloaded' : 'Nothing to play yet'); });
      }}
      onShuffle={() => void player.playTracks(items, -1, source, { shuffle: true }).then((ok) => { if (!ok) flash(offline ? 'Not downloaded' : 'Nothing to play yet'); })}
      onRadio={() => (playlist.trackCount ? void radio('playlist', playlist.id) : flash('Nothing to play yet'))}
      radioDisabled={offline}
      download={playlist.trackCount ? download : undefined}
      onMore={() => openSheet({ kind: 'actions', target: { kind: 'playlist', playlist } })}
    >
      {playlist.tracks.map((track, i) => (
        <TrackRow
          key={`${track.id}-${i}`}
          track={track}
          showDuration
          inPlaylist={liked ? undefined : playlist}
          onPress={() => (player.track?.id === track.id && here ? player.toggle() : void player.playTracks(items, i, source))}
        />
      ))}
      {!playlist.tracks.length ? (
        <Text style={styles.empty}>{liked ? 'Tap the heart on any track to add it here.' : 'This playlist is empty.'}</Text>
      ) : null}
    </DetailPage>
  );
}

const styles = StyleSheet.create({
  art: {
    width: 232,
    height: 232,
    borderRadius: 10,
    padding: 16,
    justifyContent: 'flex-end',
    borderWidth: 1,
    borderColor: colors.outline,
    elevation: 18,
  },
  heart: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  artText: { fontFamily: fonts.display, fontSize: 22, color: '#ffffffcc' },
  empty: { fontFamily: fonts.ui, fontSize: 14, color: colors.text3, textAlign: 'center', paddingVertical: 32, paddingHorizontal: 12 },
});
