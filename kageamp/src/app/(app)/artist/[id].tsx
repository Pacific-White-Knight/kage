import { useLocalSearchParams } from 'expo-router';

import { DetailLoading, DetailPage } from '@/components/DetailPage';
import { Pressable, Text } from 'react-native';

import { AlbumTile, TrackRow } from '@/components/rows';
import { Shelf } from '@/components/Shelf';
import { Avatar } from '@/components/ui';
import { colors, fonts } from '@/theme';
import { plural } from '@/lib/format';
import { artistTracks, useArtistDetail, useLibrary } from '@/lib/data';
import { useNav } from '@/lib/nav';
import { IPlaySource, trackItem, usePlayer } from '@/lib/player';
import { useRadio } from '@/lib/radio';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';

export default function ArtistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const player = usePlayer();
  const nav = useNav();
  const { flash, openSheet } = useUi();
  const { ready, offline } = useLibrary();
  const { data: artist, error, refetch } = useArtistDetail(id);
  const radio = useRadio();

  if (!artist) return <DetailLoading error={error ? error.message : null} onRetry={() => void refetch()} />;

  const source: IPlaySource = { kind: 'Artist', name: artist.name, nav: { type: 'artist', id: artist.id } };
  const here = player.source?.nav?.type === 'artist' && player.source.nav.id === artist.id;

  /** The whole catalogue in album order (Play / Shuffle). */
  const playAll = async (shuffle: boolean) => {
    try {
      const tracks = await artistTracks(api, artist.id, ready, offline);
      const started = await player.playTracks(tracks.map(trackItem), shuffle ? -1 : 0, source, { shuffle });
      if (!started) flash('Nothing downloaded by this artist');
    } catch {
      flash('Couldn’t reach your server');
    }
  };

  const popularItems = artist.popular.map(trackItem);

  return (
    <DetailPage
      art={<Avatar name={artist.name} id={artist.id} size={200} fontSize={56} url={artist.imageUrl} />}
      kicker={`ARTIST${artist.genre ? ` · ${artist.genre.toUpperCase()}` : ''}`}
      title={artist.name}
      sub={`${plural(artist.albumCount, 'album')} · ${plural(artist.trackCount, 'track')}`}
      playState={here ? (player.playWhenReady ? 'pause' : 'resume') : 'play'}
      onPlay={() => (here ? player.toggle() : void playAll(false))}
      onShuffle={() => void playAll(true)}
      onRadio={() => void radio('artist', artist.id)}
      radioDisabled={offline}
      onMore={() => openSheet({ kind: 'actions', target: { kind: 'artist', artist } })}
      rowsTitle={artist.popular.length ? 'Popular' : undefined}
      sections={(
        <>
          <Shelf title="Albums">
            {artist.albums.map((album) => (
              <AlbumTile key={album.id} album={album} width={128} sub={album.year ? String(album.year) : ''} caption={false} onPress={() => nav.openAlbum(album.id)} />
            ))}
          </Shelf>
          {!offline && artist.similar?.length ? (
            <Shelf title="Similar artists" sonic>
              {artist.similar.map((other) => (
                <Pressable key={other.id} onPress={() => nav.openArtist(other.id)} style={{ width: 128, alignItems: 'center' }}>
                  <Avatar name={other.name} id={other.id} size={128} fontSize={32} url={other.imageUrl} />
                  <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1, marginTop: 8 }} numberOfLines={1}>{other.name}</Text>
                  <Text style={{ fontFamily: fonts.ui, fontSize: 12, color: colors.text3, marginTop: 2 }} numberOfLines={1}>{other.genre || ' '}</Text>
                </Pressable>
              ))}
            </Shelf>
          ) : null}
        </>
      )}
    >
      {artist.popular.map((track, i) => (
        <TrackRow
          key={track.id}
          track={track}
          sub={track.albumTitle}
          onPress={() => (player.track?.id === track.id ? player.toggle() : void player.playTracks(popularItems, i, source))}
        />
      ))}
    </DetailPage>
  );
}
