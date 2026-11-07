import { ITrack } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Fragment } from 'react';
import { StyleSheet, Text } from 'react-native';

import { DetailLoading, DetailPage } from '@/components/DetailPage';
import { AlbumTile, TrackRow } from '@/components/rows';
import { Shelf } from '@/components/Shelf';
import { Art } from '@/components/ui';
import { lengthText, plural } from '@/lib/format';
import { keys } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { albumItems, albumTrackAsMusic, IPlaySource, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { SOON, useUi } from '@/lib/ui';
import { colors, fonts } from '@/theme';

export default function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const player = usePlayer();
  const nav = useNav();
  const { flash, openSheet } = useUi();
  const { data: album, error, refetch } = useQuery({ queryKey: keys.album(id), queryFn: () => api.album(id) });

  if (!album) return <DetailLoading error={error ? error.message : null} onRetry={() => void refetch()} />;

  const items = albumItems(album);
  const playable = album.tracks.filter((track: ITrack) => track.files?.length);
  const source: IPlaySource = { kind: 'Album', name: album.title, nav: { type: 'album', id: album.id } };
  const here = player.source?.nav?.type === 'album' && player.source.nav.id === album.id;
  const seconds = playable.reduce((sum, track) => sum + (track.duration || 0), 0);
  const multiDisc = new Set(album.tracks.map((track) => track.discNumber || 1)).size > 1;
  const moreBy = album.moreBy ?? [];

  const playFrom = (index: number) => void player.playTracks(items, index, source).catch(() => flash('Couldn’t start playback'));

  return (
    <DetailPage
      art={<Art url={album.coverUrl} size={232} radius={10} title={album.title} seed={album.id} caption captionSize={22} style={styles.heroArt} />}
      kicker={`ALBUM${album.year ? ` · ${album.year}` : ''}`}
      title={album.title}
      sub={album.artistName}
      onSub={album.artistId ? () => nav.openArtist(album.artistId as string) : undefined}
      meta={`${plural(playable.length, 'track')} · ${lengthText(seconds)}`}
      playState={here ? (player.playWhenReady ? 'pause' : 'resume') : 'play'}
      onPlay={() => (here ? player.toggle() : playFrom(0))}
      onShuffle={() => void player.playTracks(items, -1, source, { shuffle: true })}
      onRadio={() => flash(SOON.radio)}
      onDownload={() => flash(SOON.download)}
      onMore={() => openSheet({ kind: 'actions', target: { kind: 'album', album } })}
      footer={album.audioSummary}
      sections={(
        <>
          {moreBy.length ? (
            <Shelf title={`More by ${album.artistName}`}>
              {moreBy.map((other) => (
                <AlbumTile key={other.id} album={other} width={128} sub={other.year ? String(other.year) : ''} caption={false} onPress={() => nav.openAlbum(other.id)} />
              ))}
            </Shelf>
          ) : null}
          <Shelf title="Sonically similar" sonic empty="Coming soon: albums that sound like this one." />
        </>
      )}
    >
      {album.tracks.map((track, i) => {
        const index = playable.indexOf(track);
        const disc = track.discNumber || 1;
        const showDisc = multiDisc && (i === 0 || (album.tracks[i - 1].discNumber || 1) !== disc);
        const music = albumTrackAsMusic(album, track);
        const current = player.track?.id === track.id;
        return (
          <Fragment key={track.id}>
            {showDisc ? <Text style={styles.disc}>DISC {disc}</Text> : null}
            <TrackRow
              track={music}
              number={track.trackNumber ?? i + 1}
              sub=""
              showDuration
              onPress={() => {
                if (index < 0) flash('This track has no file');
                else if (current) player.toggle();
                else playFrom(index);
              }}
            />
          </Fragment>
        );
      })}
    </DetailPage>
  );
}

const styles = StyleSheet.create({
  heroArt: { elevation: 18, shadowColor: '#000', shadowOpacity: 0.7, shadowRadius: 30, shadowOffset: { width: 0, height: 24 } },
  disc: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1, color: colors.text3, paddingHorizontal: 12, paddingTop: 14, paddingBottom: 4 },
});
