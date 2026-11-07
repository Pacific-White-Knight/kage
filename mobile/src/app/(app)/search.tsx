import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OfflineBanner } from '@/components/chrome';
import { Icon } from '@/components/Icon';
import { AlbumTile, ArtistRow, TrackRow } from '@/components/rows';
import { Shelf } from '@/components/Shelf';
import { Art, Avatar, ToneBox } from '@/components/ui';
import { keys } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { trackItem, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { hueFor } from '@/lib/tone';
import { CHROME_BOTTOM, colors, fonts } from '@/theme';

export default function SearchScreen() {
  const api = useApi();
  const nav = useNav();
  const player = usePlayer();
  const [q, setQ] = useState('');
  const [needle, setNeedle] = useState('');
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setNeedle(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);

  const genres = useQuery({ queryKey: keys.genres, queryFn: () => api.genres(), staleTime: 10 * 60_000 });
  const results = useQuery({ queryKey: keys.search(needle), queryFn: () => api.musicSearch(needle), enabled: !!needle, placeholderData: (prev) => prev });

  const data = needle ? results.data : undefined;
  const any = !!data && data.artists.length + data.albums.length + data.tracks.length > 0;
  const topArtist = data?.artists[0];
  const topAlbum = data?.albums[0];
  const topTrack = data?.tracks[0];
  const source = { kind: 'Search', name: `“${needle}”`, nav: null };
  const playResults = (index: number) => {
    if (data) void player.playTracks(data.tracks.map(trackItem), index, source);
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 16 }}>
        <OfflineBanner />
        <View style={{ gap: 14, paddingHorizontal: 20, paddingTop: 6 }}>
          <Text style={styles.h1}>Search</Text>
          <View style={[styles.inputBox, focused && { borderColor: colors.accent }]}>
            <Icon name="search" size={18} color={colors.text3} strokeWidth={2} />
            <TextInput
              value={q}
              onChangeText={setQ}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder="Artists, albums, tracks, genres"
              placeholderTextColor={colors.text3}
              style={styles.input}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              selectionColor={colors.accent}
            />
            {q ? (
              <Pressable onPress={() => setQ('')} style={styles.clear} accessibilityLabel="Clear" hitSlop={6}>
                <Icon name="close" size={12} strokeWidth={2.6} />
              </Pressable>
            ) : null}
          </View>
        </View>

        {!needle ? (
          <View style={{ gap: 12, paddingHorizontal: 20, marginTop: 20 }}>
            <Text style={styles.sectionTitle}>Browse genres</Text>
            {genres.isLoading ? <ActivityIndicator color={colors.accent} /> : null}
            <View style={styles.genreGrid}>
              {(genres.data ?? []).slice(0, 8).map((genre) => (
                <Pressable key={genre.name} onPress={() => setQ(genre.name)} style={styles.genreCell}>
                  <ToneBox hue={hueFor(genre.name)} l={0.4} c={0.1} style={styles.genre}>
                    <Text style={styles.genreName} numberOfLines={1}>{genre.name}</Text>
                    <Text style={styles.genreCount}>{genre.trackCount} TRACKS</Text>
                  </ToneBox>
                </Pressable>
              ))}
            </View>
            {!genres.isLoading && !genres.data?.length ? (
              <Text style={styles.muted}>No genre tags in your library yet.</Text>
            ) : null}
          </View>
        ) : null}

        {needle && !data && results.isFetching ? <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} /> : null}
        {needle && results.error && !data ? <Text style={styles.noMatch}>{results.error.message}</Text> : null}

        {needle && any && data ? (
          <View style={{ marginTop: 20 }}>
            <Pressable
              onPress={() => {
                if (topArtist) nav.openArtist(topArtist.id);
                else if (topAlbum) nav.openAlbum(topAlbum.id);
                else playResults(0);
              }}
              style={styles.topCard}
            >
              {topArtist ? <Avatar name={topArtist.name} id={topArtist.id} size={80} fontSize={24} />
                : topAlbum ? <Art url={topAlbum.coverUrl} size={80} radius={6} title={topAlbum.title} seed={topAlbum.id} />
                  : topTrack ? <Art url={topTrack.coverUrl} size={80} radius={6} title={topTrack.albumTitle} seed={topTrack.albumId} /> : null}
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={styles.topKicker}>TOP RESULT · {topArtist ? 'ARTIST' : topAlbum ? 'ALBUM' : 'TRACK'}</Text>
                <Text style={styles.topTitle} numberOfLines={2}>{topArtist?.name ?? topAlbum?.title ?? topTrack?.title}</Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {topArtist ? topArtist.genre || 'Artist'
                    : topAlbum ? [topAlbum.artistName, topAlbum.year].filter(Boolean).join(' · ')
                      : topTrack?.artistName}
                </Text>
              </View>
            </Pressable>

            {data.tracks.length ? (
              <View style={{ paddingHorizontal: 8, marginTop: 24 }}>
                <Text style={[styles.sectionTitle, { paddingHorizontal: 12, paddingBottom: 6, fontSize: 19 }]}>Tracks</Text>
                {data.tracks.slice(0, 6).map((track, i) => (
                  <TrackRow key={track.id} track={track} sub={`${track.artistName} · ${track.albumTitle}`} onPress={() => playResults(i)} />
                ))}
              </View>
            ) : null}

            {data.albums.length ? (
              <Shelf title="Albums">
                {data.albums.map((album) => (
                  <AlbumTile key={album.id} album={album} width={128} caption={false} onPress={() => nav.openAlbum(album.id)} />
                ))}
              </Shelf>
            ) : null}

            {data.artists.length ? (
              <View style={{ paddingHorizontal: 8, marginTop: 24 }}>
                <Text style={[styles.sectionTitle, { paddingHorizontal: 12, paddingBottom: 6, fontSize: 19 }]}>Artists</Text>
                {data.artists.map((artist) => (
                  <ArtistRow key={artist.id} artist={artist} compact onPress={() => nav.openArtist(artist.id)} />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {needle && data && !any ? (
          <View style={{ paddingVertical: 56, paddingHorizontal: 32, alignItems: 'center', gap: 8 }}>
            <Text style={[styles.sectionTitle, { fontSize: 19, textAlign: 'center' }]}>No matches for “{needle}”</Text>
            <Text style={styles.muted}>Try an artist, album, track or genre.</Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  h1: { fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.64, color: colors.text1, height: 44, textAlignVertical: 'center' },
  inputBox: {
    height: 44,
    borderRadius: 10,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
  },
  input: { flex: 1, minWidth: 0, color: colors.text1, fontFamily: fonts.ui, fontSize: 16, paddingVertical: 0 },
  clear: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { fontFamily: fonts.displayMedium, fontSize: 21, color: colors.text1 },
  genreGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  genreCell: { width: '48.4%' },
  genre: { height: 84, borderRadius: 10, padding: 12, justifyContent: 'space-between', borderWidth: 1, borderColor: colors.outline },
  genreName: { fontFamily: fonts.display, fontSize: 18, color: colors.white },
  genreCount: { fontFamily: fonts.mono, fontSize: 11, color: '#FFFFFFcc' },
  muted: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  topCard: {
    marginHorizontal: 20,
    padding: 16,
    borderRadius: 12,
    backgroundColor: colors.surface1,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  topKicker: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1, color: colors.accent },
  topTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 24, color: colors.text1 },
  noMatch: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center', marginTop: 40, paddingHorizontal: 32 },
});
