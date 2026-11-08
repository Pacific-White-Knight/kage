import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Fragment } from 'react';
import { StyleSheet, Text } from 'react-native';

import { DetailLoading, DetailPage } from '@/components/DetailPage';
import { AlbumTile, TrackRow } from '@/components/rows';
import { Shelf } from '@/components/Shelf';
import { Art } from '@/components/ui';
import { useAlbumDetail, useLibrary } from '@/lib/data';
import { useDownloadButton } from '@/lib/downloads';
import { lengthText, plural } from '@/lib/format';
import { useNav } from '@/lib/nav';
import { albumItems, IPlaySource, usePlayer } from '@/lib/player';
import { useRadio } from '@/lib/radio';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';
import { colors, fonts } from '@/theme';

export default function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const player = usePlayer();
  const nav = useNav();
  const { offline } = useLibrary();
  const { flash, openSheet } = useUi();
  const { data: album, error, refetch } = useAlbumDetail(id);
  const api = useApi();
  const radio = useRadio();
  const similar = useQuery({ queryKey: ['albumSimilar', id], queryFn: () => api.albumSimilar(id), enabled: !offline, staleTime: 10 * 60_000 });
  const download = useDownloadButton('album', album?.id, album?.title ?? '', album?.coverUrl ?? null);

  if (!album) return <DetailLoading error={error ? error.message : null} onRetry={() => void refetch()} />;

  const items = albumItems(album);
  const source: IPlaySource = { kind: 'Album', name: album.title, nav: { type: 'album', id: album.id } };
  const here = player.source?.nav?.type === 'album' && player.source.nav.id === album.id;
  const seconds = album.tracks.reduce((sum, track) => sum + (track.duration || 0), 0);
  const multiDisc = new Set(album.tracks.map((track) => track.discNumber || 1)).size > 1;

  const play = (index: number, shuffle = false) => {
    void player.playTracks(items, index, source, { shuffle })
      .then((started) => { if (!started) flash('Not downloaded'); })
      .catch(() => flash('Couldn’t start playback'));
  };

  return (
    <DetailPage
      art={<Art url={album.coverUrl} size={232} radius={10} title={album.title} seed={album.id} caption captionSize={22} style={styles.heroArt} />}
      kicker={`ALBUM${album.year ? ` · ${album.year}` : ''}`}
      title={album.title}
      sub={album.artistName}
      onSub={album.artistId ? () => nav.openArtist(album.artistId as string) : undefined}
      meta={`${plural(album.tracks.length, 'track')} · ${lengthText(seconds)}`}
      playState={here ? (player.playWhenReady ? 'pause' : 'resume') : 'play'}
      onPlay={() => (here ? player.toggle() : play(0))}
      onShuffle={() => play(-1, true)}
      onRadio={() => void radio('album', album.id)}
      radioDisabled={offline}
      download={download}
      onMore={() => openSheet({
        kind: 'actions',
        target: { kind: 'album', album: { id: album.id, title: album.title, year: album.year, artistName: album.artistName, artistId: album.artistId, coverUrl: album.coverUrl } },
      })}
      footer={album.audioSummary}
      sections={(
        <>
          {album.moreBy.length ? (
            <Shelf title={`More by ${album.artistName}`}>
              {album.moreBy.map((other) => (
                <AlbumTile key={other.id} album={other} width={128} sub={other.year ? String(other.year) : ''} caption={false} onPress={() => nav.openAlbum(other.id)} />
              ))}
            </Shelf>
          ) : null}
          {!offline && similar.data?.length ? (
            <Shelf title="Sonically similar" sonic>
              {similar.data.map((other) => (
                <AlbumTile key={other.id} album={other} width={128} caption={false} onPress={() => nav.openAlbum(other.id)} />
              ))}
            </Shelf>
          ) : null}
        </>
      )}
    >
      {album.tracks.map((track, i) => {
        const disc = track.discNumber || 1;
        const showDisc = multiDisc && (i === 0 || (album.tracks[i - 1].discNumber || 1) !== disc);
        const current = player.track?.id === track.id;
        return (
          <Fragment key={track.id}>
            {showDisc ? <Text style={styles.disc}>DISC {disc}</Text> : null}
            <TrackRow
              track={track}
              number={track.trackNumber ?? i + 1}
              sub=""
              showDuration
              onPress={() => (current ? player.toggle() : play(i))}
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
