import { Stack, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { BackHandler, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MiniPlayer, TabBar, Toast } from '@/components/chrome';
import { NowPlaying } from '@/components/NowPlaying';
import { Sheets } from '@/components/sheets';
import { UpdateBanner } from '@/components/UpdateBanner';
import { downloadedTracks, useLibrary } from '@/lib/data';
import { useAudioRefresh } from '@/lib/audio';
import { useHomeRefresh, useLikeSync } from '@/lib/library';
import { AudioEngine } from '@modules/audio-engine';
import { useNav } from '@/lib/nav';
import { trackItem, usePlayer } from '@/lib/player';
import { useUi } from '@/lib/ui';
import { colors, TAB_BAR_HEIGHT } from '@/theme';

export const unstable_settings = { anchor: 'index' };

/**
 * Signed-in area, laid out like the design: one stack (a tab root with album/artist/playlist
 * pages on top), the mini player and tab bar floating over it, and Now Playing, sheets and toasts
 * as overlays above everything.
 */
export default function AppLayout() {
  const insets = useSafeAreaInsets();
  const { nowPlaying, setNowPlaying, sheet, closeSheet, flash } = useUi();
  const nav = useNav();
  const pathname = usePathname();
  const player = usePlayer();
  const refreshHome = useHomeRefresh();
  useLikeSync();
  // The engine carried on past the end of the queue with similar music (also from the car).
  useEffect(() => {
    const sub = AudioEngine.addListener('onAutoplay', () => flash('Playing similar music'));
    return () => sub.remove();
  }, [flash]);
  const trackId = player.track?.id;
  const { offline, forced } = useLibrary();

  // Android back: close the top overlay first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheet) {
        closeSheet();
        return true;
      }
      if (nowPlaying) {
        setNowPlaying(false);
        return true;
      }
      // Another tab's top screen: back goes Home before leaving the app.
      if (pathname === '/library' || pathname === '/search' || pathname === '/downloads') {
        nav.goTab('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [sheet, nowPlaying, closeSheet, setNowPlaying, pathname, nav]);

  // Going offline while a track that isn't downloaded is current: switch to downloaded music, paused.
  const { playTracks } = player;
  useEffect(() => {
    if (!offline || !trackId) return;
    let cancelled = false;
    void downloadedTracks().then((tracks) => {
      if (cancelled || tracks.some((t) => t.id === trackId) || !tracks.length) return;
      void playTracks(tracks.map(trackItem), 0, { kind: 'Downloads', name: 'Downloaded music', nav: { type: 'downloads' } }, { paused: true });
    }).catch(() => {});
    return () => { cancelled = true; };
    // Only when offline starts, not on every track change while offline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  // Say so when we go offline or come back (the design has no banner).
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current === offline) return;
    wasOffline.current = offline;
    if (offline) flash(forced ? 'Offline mode · playing downloads only' : 'Server unreachable · playing downloads only');
    else flash('Back online');
  }, [offline, forced, flash]);

  // A finished listen changes Jump back in.
  useEffect(() => {
    if (trackId) refreshHome();
  }, [trackId, refreshHome]);

  // Audiobooks / radio: pages show progress, so refresh them when a part changes or pauses
  // (after a moment, so the engine has saved it).
  const refreshAudio = useAudioRefresh();
  const audioNow = player.track?.kind === 'audio';
  useEffect(() => {
    if (!audioNow) return undefined;
    const timer = setTimeout(refreshAudio, 1500);
    return () => clearTimeout(timer);
  }, [audioNow, trackId, player.playWhenReady, refreshAudio]);

  // Back online: send progress saved while offline, then reload audio pages.
  useEffect(() => {
    if (offline) return undefined;
    void AudioEngine.audioFlush().catch(() => {});
    const timer = setTimeout(refreshAudio, 2500);
    return () => clearTimeout(timer);
  }, [offline, refreshAudio]);

  // Nothing to show once the queue is gone (e.g. after signing out).
  useEffect(() => {
    if (!player.track && nowPlaying) setNowPlaying(false);
  }, [player.track, nowPlaying, setNowPlaying]);

  const tabBarTop = TAB_BAR_HEIGHT + insets.bottom;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
        <Stack.Screen name="index" options={{ animation: 'none' }} />
        <Stack.Screen name="library" options={{ animation: 'none' }} />
        <Stack.Screen name="search" options={{ animation: 'none' }} />
        <Stack.Screen name="downloads" options={{ animation: 'none' }} />
        <Stack.Screen name="album/[id]" />
        <Stack.Screen name="artist/[id]" />
        <Stack.Screen name="playlist/[id]" />
        <Stack.Screen name="audio/[id]" />
      </Stack>
      <MiniPlayer bottom={tabBarTop + 8} />
      <TabBar />
      {nowPlaying ? null : <UpdateBanner />}
      {nowPlaying ? <NowPlaying /> : null}
      <Sheets />
      <Toast bottom={tabBarTop + 84} />
    </View>
  );
}
