import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';

import { DetailLoading, DetailPage } from '@/components/DetailPage';
import { AlbumTile, TrackRow } from '@/components/rows';
import { Shelf } from '@/components/Shelf';
import { Avatar } from '@/components/ui';
import { plural } from '@/lib/format';
import { keys } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { IPlaySource, trackItem, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { SOON, useUi } from '@/lib/ui';

export default function ArtistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const player = usePlayer();
  const nav = useNav();
  const { flash, openSheet } = useUi();
  const { data: artist, error, refetch } = useQuery({ queryKey: keys.artist(id), queryFn: () => api.artist(id) });

  if (!artist) return <DetailLoading error={error ? error.message : null} onRetry={() => void refetch()} />;

  const source: IPlaySource = { kind: 'Artist', name: artist.name, nav: { type: 'artist', id: artist.id } };
  const here = player.source?.nav?.type === 'artist' && player.source.nav.id === artist.id;

  /** The whole catalogue in album order (Play / Shuffle). */
  const playAll = async (shuffle: boolean) => {
    try {
      const page = await api.tracks({ artistId: artist.id, sort: 'album', limit: 200 });
      await player.playTracks(page.items.map(trackItem), shuffle ? -1 : 0, source, { shuffle });
    } catch {
      flash('Couldn’t reach your server');
    }
  };

  const popularItems = artist.popular.map(trackItem);

  return (
    <DetailPage
      art={<Avatar name={artist.name} id={artist.id} size={200} fontSize={56} />}
      kicker={`ARTIST${artist.genre ? ` · ${artist.genre.toUpperCase()}` : ''}`}
      title={artist.name}
      sub={`${plural(artist.albumCount, 'album')} · ${plural(artist.trackCount, 'track')}`}
      playState={here ? (player.playWhenReady ? 'pause' : 'resume') : 'play'}
      onPlay={() => (here ? player.toggle() : void playAll(false))}
      onShuffle={() => void playAll(true)}
      onRadio={() => flash(SOON.radio)}
      onMore={() => openSheet({ kind: 'actions', target: { kind: 'artist', artist } })}
      rowsTitle={artist.popular.length ? 'Popular' : undefined}
      sections={(
        <>
          <Shelf title="Albums">
            {artist.albums.map((album) => (
              <AlbumTile key={album.id} album={album} width={128} sub={album.year ? String(album.year) : ''} caption={false} onPress={() => nav.openAlbum(album.id)} />
            ))}
          </Shelf>
          <Shelf title="Similar artists" sonic empty="Coming soon: artists that sound like this one." />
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
