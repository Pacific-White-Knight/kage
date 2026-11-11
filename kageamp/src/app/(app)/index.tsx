import { IMusicStation } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OfflineIcon } from '@/components/chrome';
import { Icon } from '@/components/Icon';
import { AudioTile } from '@/components/audioRows';
import { AlbumTile } from '@/components/rows';
import { Shelf } from '@/components/Shelf';
import { Art, Chip, Eq, IconButton, ToneBox } from '@/components/ui';
import { useAudioLibrary } from '@/lib/audio';
import { useDownloadedAlbums, useLibrary } from '@/lib/data';
import { MOODS, useRadio } from '@/lib/radio';
import { keys } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { trackItem, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { hueFor } from '@/lib/tone';
import { useUi } from '@/lib/ui';
import { CHROME_BOTTOM, colors, fonts } from '@/theme';


const STATION_HUES: Record<string, number> = { library: 75, 'deep-cuts': 285, rediscover: 160, 'sonic-journey': 205 };

const greeting = () => {
  const hour = new Date().getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
};

export default function HomeScreen() {
  const api = useApi();
  const nav = useNav();
  const player = usePlayer();
  const { flash, openSheet } = useUi();
  const { offline, sync } = useLibrary();
  const radio = useRadio();
  const home = useQuery({ queryKey: keys.home, queryFn: () => api.musicHome(), enabled: !offline });
  const downloaded = useDownloadedAlbums(offline);
  const audio = useAudioLibrary();
  const listening = (audio.data?.continueIds ?? [])
    .map((id) => audio.data?.collections.find((row) => row.id === id))
    .filter((row): row is NonNullable<typeof row> => !!row);

  const playStation = async (station: IMusicStation) => {
    if (!station.available) {
      flash(station.unavailableReason || 'Not available yet');
      return;
    }
    try {
      const result = await api.station(station.key);
      if (!result.tracks.length) {
        flash('Nothing to play yet');
        return;
      }
      await player.playTracks(result.tracks.map(trackItem), 0, { kind: 'Station', name: result.name, nav: null });
      flash(`Starting ${result.name}`);
    } catch {
      flash('Couldn’t reach your server');
    }
  };

  const data = home.data;
  const jump = data?.recentlyPlayed ?? [];

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView
        contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 16 }}
        refreshControl={<RefreshControl refreshing={home.isRefetching} onRefresh={() => { void sync(); if (!offline) void home.refetch(); }} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.surface2} />}
      >
        <View style={styles.header}>
          <Text style={styles.h1}>{greeting()}</Text>
          <OfflineIcon />
          <IconButton onPress={() => openSheet({ kind: 'settings' })} label="Playback settings">
            <Icon name="sliders" size={20} color={colors.text2} />
          </IconButton>
        </View>

        {offline ? null : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.moods}>
            {MOODS.map((mood) => {
              const active = player.source?.kind === 'Mood' && player.source.name === mood.label;
              return (
                <Chip
                  key={mood.key}
                  label={mood.label}
                  active={active}
                  icon={active ? <Eq size={12} playing={player.isPlaying} color={colors.onAccent} /> : undefined}
                  onPress={() => void radio('mood', mood.key)}
                />
              );
            })}
          </ScrollView>
        )}

        {!offline && !data && home.isLoading ? <ActivityIndicator color={colors.accent} style={{ marginTop: 48 }} /> : null}
        {!offline && !data && home.error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{home.error.message}</Text>
            <Pressable onPress={() => void home.refetch()} hitSlop={8}><Text style={styles.link}>Try again</Text></Pressable>
          </View>
        ) : null}

        {jump.length ? (
          <View style={styles.jumpGrid}>
            {jump.slice(0, 6).map((album) => {
              const playing = player.source?.nav?.type === 'album' && player.source.nav.id === album.id;
              return (
                <Pressable key={album.id} onPress={() => nav.openAlbum(album.id)} style={({ pressed }) => [styles.jump, pressed && { backgroundColor: colors.surface3 }]}>
                  <Art url={album.coverUrl} size={56} radius={0} title={album.title} seed={album.id}>
                    {playing ? <View style={styles.eqCenter}><Eq size={14} playing={player.isPlaying} /></View> : null}
                  </Art>
                  <Text style={styles.jumpTitle} numberOfLines={2}>{album.title}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {listening.length ? (
          <Shelf title="Continue listening">
            {listening.map((row) => <AudioTile key={row.id} collection={row} width={128} onPress={() => nav.openAudio(row.id)} />)}
          </Shelf>
        ) : null}

        {data && !offline ? (
          <>
            <Shelf title="Stations" right={<Text style={styles.aside}>Built from your library</Text>}>
              {data.stations.map((station) => {
                const active = player.source?.kind === 'Station' && player.source.name === station.name;
                return (
                  <Pressable key={station.key} onPress={() => void playStation(station)}>
                    <ToneBox
                      hue={STATION_HUES[station.key] ?? hueFor(station.key)}
                      l={0.4}
                      c={0.1}
                      style={[styles.station, active && styles.stationActive, !station.available && { opacity: 0.45 }]}
                    >
                      <View style={styles.stationTop}>
                        <View style={styles.stationIcon}><Icon name="radio" size={18} /></View>
                        {active ? (
                          <View style={styles.onAir}><Eq size={9} playing={player.isPlaying} /><Text style={styles.onAirText}>ON AIR</Text></View>
                        ) : null}
                      </View>
                      <View style={{ gap: 4 }}>
                        <Text style={styles.stationName}>{station.name}</Text>
                        <Text style={styles.stationSub}>{station.available ? station.sub : station.unavailableReason?.includes('soon') ? 'Coming soon' : station.sub}</Text>
                      </View>
                    </ToneBox>
                  </Pressable>
                );
              })}
            </Shelf>

            {data.topArtists.length ? (
              <Shelf title="Your mixes">
                {data.topArtists.map((artist) => (
                  <Pressable key={artist.id} onPress={() => void radio('mix', artist.id)} style={{ width: 140 }}>
                    <ToneBox hue={hueFor(artist.id)} l={0.4} c={0.1} style={styles.mix}>
                      <Text style={styles.mixKicker}>MIX</Text>
                      <Text style={styles.mixName} numberOfLines={3}>{artist.name}</Text>
                    </ToneBox>
                    <Text style={styles.tileTitle} numberOfLines={1}>{artist.name} mix</Text>
                    <Text style={styles.tileSub} numberOfLines={2}>
                      {artist.similarNames?.length ? `With ${artist.similarNames.join(' and ')}` : `${artist.name} and similar music`}
                    </Text>
                  </Pressable>
                ))}
              </Shelf>
            ) : null}

            <Shelf
              title="Recently added"
              right={<Pressable onPress={() => nav.goTab('library')} hitSlop={8}><Text style={styles.link}>See all</Text></Pressable>}
            >
              {data.recentlyAdded.slice(0, 8).map((album) => (
                <AlbumTile key={album.id} album={album} width={140} onPress={() => nav.openAlbum(album.id)} />
              ))}
            </Shelf>
          </>
        ) : null}

        {offline ? (
          downloaded.data?.length ? (
            <Shelf
              title="Downloaded albums"
              right={<Pressable onPress={() => nav.goTab('library')} hitSlop={8}><Text style={styles.link}>See all</Text></Pressable>}
            >
              {downloaded.data.map((album) => (
                <AlbumTile key={album.id} album={album} width={140} onPress={() => nav.openAlbum(album.id)} />
              ))}
            </Shelf>
          ) : (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>Nothing downloaded yet. Download albums and playlists to play them without a connection.</Text>
            </View>
          )
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 20, paddingRight: 8, height: 48, marginTop: 6 },
  h1: { flex: 1, fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.64, color: colors.text1 },
  moods: { gap: 8, paddingHorizontal: 20, marginTop: 24 },
  jumpGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 20, marginTop: 24 },
  jump: {
    width: '48.6%',
    height: 56,
    borderRadius: 8,
    backgroundColor: colors.surface2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    overflow: 'hidden',
  },
  jumpTitle: { flex: 1, fontFamily: fonts.uiSemi, fontSize: 13, lineHeight: 16, color: colors.text1, paddingRight: 8 },
  eqCenter: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0B0B0D66' },
  aside: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  station: {
    width: 156,
    height: 188,
    borderRadius: 12,
    padding: 14,
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.outline,
  },
  stationActive: { borderWidth: 2, borderColor: colors.accent },
  stationTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stationIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#0B0B0D80', alignItems: 'center', justifyContent: 'center' },
  onAir: { height: 22, paddingHorizontal: 7, borderRadius: 4, backgroundColor: '#0B0B0Dcc', flexDirection: 'row', alignItems: 'center', gap: 5 },
  onAirText: { fontFamily: fonts.mono, fontSize: 9, letterSpacing: 0.5, color: colors.accent },
  stationName: { fontFamily: fonts.display, fontSize: 20, lineHeight: 21, color: colors.white },
  stationSub: { fontFamily: fonts.ui, fontSize: 12, lineHeight: 16, color: '#FFFFFFcc' },
  mix: { width: 140, height: 140, borderRadius: 8, padding: 12, justifyContent: 'space-between', borderWidth: 1, borderColor: colors.outline },
  mixKicker: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1.2, color: '#FFFFFFcc' },
  mixName: { fontFamily: fonts.display, fontSize: 17, lineHeight: 18, color: colors.white },
  tileTitle: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1, marginTop: 8 },
  tileSub: { fontFamily: fonts.ui, fontSize: 12, lineHeight: 16, color: colors.text3, marginTop: 2 },
  link: { fontFamily: fonts.ui, fontSize: 13, color: colors.accent },
  errorBox: { alignItems: 'center', gap: 10, marginTop: 48, paddingHorizontal: 32 },
  errorText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center' },
});
