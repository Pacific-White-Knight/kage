import { IAlbumCard, IAudioCollection, IMusicArtist, IMusicPlaylist, IMusicTrack } from '@media-ninja/shared';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AudioTile } from '@/components/audioRows';
import { Icon } from '@/components/Icon';
import { AlbumTile, ArtistRow, TrackRow } from '@/components/rows';
import { Chip, Pressy, ToneBox } from '@/components/ui';
import { useAudioLibrary } from '@/lib/audio';
import { plural } from '@/lib/format';
import { useLibrary, useLibraryPages, usePlaylists } from '@/lib/data';
import { useNav } from '@/lib/nav';
import { usePlaylistEdit } from '@/lib/playlists';
import { trackItem, usePlayer } from '@/lib/player';
import { useUi } from '@/lib/ui';
import { hueFor } from '@/lib/tone';
import { CHROME_BOTTOM, colors, fonts } from '@/theme';

type LibTab = 'albums' | 'artists' | 'tracks' | 'playlists' | 'audio';
const TABS: { key: LibTab; label: string }[] = [
  { key: 'albums', label: 'Albums' },
  { key: 'artists', label: 'Artists' },
  { key: 'tracks', label: 'Tracks' },
  { key: 'playlists', label: 'Playlists' },
  // Audio libraries: audiobooks, old-time radio, comedy.
  { key: 'audio', label: 'Audio' },
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const audioSortTitle = (row: IAudioCollection) => (row.groupTitle ? `${row.groupTitle} ${row.title}` : row.title).replace(/^(the|a|an)\s+/i, '');

type Row =
  | { kind: 'albums'; pair: IAlbumCard[] }
  | { kind: 'audios'; pair: IAudioCollection[] }
  | { kind: 'artist'; artist: IMusicArtist }
  | { kind: 'track'; track: IMusicTrack; index: number }
  | { kind: 'playlist'; playlist: IMusicPlaylist }
  | { kind: 'newPlaylist' };

export default function LibraryScreen() {
  const nav = useNav();
  const player = usePlayer();
  const { flash, openSheet } = useUi();
  const edit = usePlaylistEdit();
  const { offline, downloads } = useLibrary();
  const [tab, setTab] = useState<LibTab>('albums');
  const [downloadedChip, setDownloadedChip] = useState(false);
  // Offline shows only downloaded music, and the chip stays on.
  const downloadedOnly = downloadedChip || offline;

  const albums = useLibraryPages<IAlbumCard>('albums', { downloadedOnly, enabled: tab === 'albums' });
  const artists = useLibraryPages<IMusicArtist>('artists', { downloadedOnly, enabled: tab === 'artists' });
  const tracks = useLibraryPages<IMusicTrack>('tracks', { downloadedOnly, enabled: tab === 'tracks' });
  const playlists = usePlaylists(tab === 'playlists');
  const audio = useAudioLibrary(tab === 'audio');
  const downloadedAudio = new Set(downloads.filter((d) => d.kind === 'audio').map((d) => d.refId));
  const audioRows = (audio.data?.collections ?? [])
    .filter((row) => !downloadedOnly || downloadedAudio.has(row.id))
    .sort((a, b) => collator.compare(audioSortTitle(a), audioSortTitle(b)));
  const downloadedPlaylists = new Set(downloads.filter((d) => d.kind === 'playlist' && d.state === 'done').map((d) => d.refId));
  const playlistRows = (playlists.data ?? []).filter((p) => !downloadedOnly || downloadedPlaylists.has(p.id));

  const active = tab === 'albums' ? albums : tab === 'artists' ? artists : tab === 'tracks' ? tracks : null;
  const total = tab === 'playlists' ? playlistRows.length : tab === 'audio' ? audioRows.length : active?.data?.pages[0]?.total ?? 0;

  const allTracks = tracks.data?.pages.flatMap((page) => page.items) ?? [];
  let rows: Row[] = [];
  {
    if (tab === 'albums') {
      const list = albums.data?.pages.flatMap((page) => page.items) ?? [];
      for (let i = 0; i < list.length; i += 2) rows.push({ kind: 'albums', pair: list.slice(i, i + 2) });
    } else if (tab === 'artists') {
      rows = (artists.data?.pages.flatMap((page) => page.items) ?? []).map((artist) => ({ kind: 'artist' as const, artist }));
    } else if (tab === 'tracks') {
      rows = allTracks.map((track, index) => ({ kind: 'track' as const, track, index }));
    } else if (tab === 'audio') {
      for (let i = 0; i < audioRows.length; i += 2) rows.push({ kind: 'audios', pair: audioRows.slice(i, i + 2) });
    } else {
      rows = playlistRows.map((playlist) => ({ kind: 'playlist' as const, playlist }));
      // The design's "New playlist" row leads the list (not while loading, and not over the
      // "Nothing downloaded here" note).
      if (!playlists.isLoading && (!downloadedOnly || rows.length)) rows.unshift({ kind: 'newPlaylist' });
    }
  }
  const loading = tab === 'playlists' ? playlists.isLoading : tab === 'audio' ? audio.isLoading : !!active?.isLoading;
  const error = tab === 'playlists' ? playlists.error : tab === 'audio' ? audio.error : active?.error;

  const renderRow = ({ item }: { item: Row }) => {
    switch (item.kind) {
      case 'albums':
        return (
          <View style={styles.gridRow}>
            {item.pair.map((album) => <AlbumTile key={album.id} album={album} onPress={() => nav.openAlbum(album.id)} />)}
            {item.pair.length === 1 ? <View style={{ flex: 1 }} /> : null}
          </View>
        );
      case 'audios':
        return (
          <View style={styles.gridRow}>
            {item.pair.map((collection) => <AudioTile key={collection.id} collection={collection} onPress={() => nav.openAudio(collection.id)} />)}
            {item.pair.length === 1 ? <View style={{ flex: 1 }} /> : null}
          </View>
        );
      case 'artist':
        return <View style={{ paddingHorizontal: 8 }}><ArtistRow artist={item.artist} onPress={() => nav.openArtist(item.artist.id)} /></View>;
      case 'track':
        return (
          <View style={{ paddingHorizontal: 8 }}>
            <TrackRow
              track={item.track}
              sub={`${item.track.artistName} · ${item.track.albumTitle}`}
              onPress={() => void player.playTracks(allTracks.map(trackItem), item.index, { kind: 'Library', name: downloadedOnly ? 'Downloaded tracks' : 'All tracks', nav: null })}
            />
          </View>
        );
      case 'newPlaylist':
        return (
          <View style={{ paddingHorizontal: 8 }}>
            <Pressy onPress={() => { if (edit.guard()) openSheet({ kind: 'newPlaylist' }); }} style={styles.playlistRow}>
              <View style={styles.newArt}><Icon name="plus" size={22} color={colors.accent} /></View>
              <Text style={[styles.rowTitle, { flex: 1 }]}>New playlist</Text>
            </Pressy>
          </View>
        );
      default: {
        const p = item.playlist;
        const liked = p.kind === 'liked';
        return (
          <View style={{ paddingHorizontal: 8 }}>
            <Pressy onPress={() => nav.openPlaylist(p.id)} style={styles.playlistRow}>
              <ToneBox hue={liked ? 80 : hueFor(p.id)} l={liked ? 0.62 : 0.36} c={liked ? 0.12 : 0.08} style={styles.playlistArt}>
                {liked ? <Icon name="heart" size={22} color={colors.onAccent} filled /> : null}
              </ToneBox>
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>{p.name}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  {downloadedPlaylists.has(p.id) ? <Icon name="downloaded" size={12} /> : null}
                  <Text style={styles.rowSub}>{plural(p.trackCount, 'track')}</Text>
                </View>
              </View>
              <Icon name="chevronRight" size={16} color={colors.text3} />
            </Pressy>
          </View>
        );
      }
    }
  };

  const header = (
    <View style={{ gap: 16, paddingTop: 6, paddingBottom: 12 }}>
      <View style={styles.header}>
        <Text style={styles.h1}>Library</Text>
        <Pressable
          onPress={() => (offline ? flash('Offline · showing downloads only') : setDownloadedChip((on) => !on))}
          style={[styles.dlChip, downloadedOnly && { backgroundColor: colors.accent, borderColor: colors.accent }]}
        >
          <Icon name="download" size={15} color={downloadedOnly ? colors.onAccent : colors.text1} strokeWidth={2} />
          <Text style={[styles.dlChipText, downloadedOnly && { color: colors.onAccent }]}>Downloaded</Text>
        </Pressable>
      </View>
      <View style={styles.tabsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingLeft: 20 }} style={{ flex: 1 }}>
          {TABS.map((t) => <Chip key={t.key} label={t.label} variant="solid" active={tab === t.key} onPress={() => setTab(t.key)} />)}
        </ScrollView>
        <Text style={styles.count}>{total}</Text>
      </View>
    </View>
  );

  const empty = loading ? (
    <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
  ) : downloadedOnly && !error ? (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle}>Nothing downloaded here</Text>
      <Text style={styles.emptyText}>Tap the download button on an album, playlist or audiobook to keep it on this device.</Text>
    </View>
  ) : loading ? (
    <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
  ) : error ? (
    <Text style={styles.errorText}>{error.message}</Text>
  ) : tab === 'audio' ? (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle}>No audiobooks or radio yet</Text>
      <Text style={styles.emptyText}>Add a folder as an Audio library in Media Ninja’s Settings → Libraries on your PC.</Text>
    </View>
  ) : undefined;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <FlatList
        // A new section or filter starts at the top (an offline list can be much shorter).
        key={`${tab}:${downloadedOnly}`}
        data={rows}
        keyExtractor={(row, i) => (row.kind === 'albums' ? `a${row.pair[0]?.id}` : row.kind === 'audios' ? `au${row.pair[0]?.id}` : row.kind === 'artist' ? row.artist.id
          : row.kind === 'track' ? `${row.track.id}-${row.index}` : row.kind === 'playlist' ? row.playlist.id : row.kind === 'newPlaylist' ? 'new' : String(i))}
        renderItem={renderRow}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 16 }}
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (active?.hasNextPage && !active.isFetchingNextPage) void active.fetchNextPage();
        }}
        ListFooterComponent={active?.isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : undefined}
        initialNumToRender={12}
        windowSize={9}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 12, height: 44 },
  h1: { fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.64, color: colors.text1 },
  dlChip: {
    marginLeft: 'auto',
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dlChipText: { fontFamily: fonts.uiMedium, fontSize: 13, color: colors.text1 },
  tabsRow: { flexDirection: 'row', alignItems: 'center' },
  count: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, paddingLeft: 8, paddingRight: 20 },
  gridRow: { flexDirection: 'row', gap: 14, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 16 },
  playlistRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8 },
  playlistArt: {
    width: 56,
    height: 56,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.outline,
  },
  newArt: {
    width: 56,
    height: 56,
    borderRadius: 6,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontFamily: fonts.uiMedium, fontSize: 16, color: colors.text1 },
  rowSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  emptyBox: {
    marginTop: 24,
    marginHorizontal: 20,
    paddingVertical: 48,
    paddingHorizontal: 24,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    borderRadius: 12,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontFamily: fonts.displayMedium, fontSize: 19, color: colors.text1 },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text3, textAlign: 'center' },
  errorText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center', marginTop: 40, paddingHorizontal: 32 },
});
