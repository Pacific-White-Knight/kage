import { Stack, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { BackHandler, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MiniPlayer, TabBar, Toast } from '@/components/chrome';
import { NowPlaying } from '@/components/NowPlaying';
import { Sheets } from '@/components/sheets';
import { useHomeRefresh, useLikeSync } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { usePlayer } from '@/lib/player';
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
  const { nowPlaying, setNowPlaying, sheet, closeSheet } = useUi();
  const nav = useNav();
  const pathname = usePathname();
  const player = usePlayer();
  const refreshHome = useHomeRefresh();
  useLikeSync();
  const trackId = player.track?.id;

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

  // A finished listen changes Jump back in.
  useEffect(() => {
    if (trackId) refreshHome();
  }, [trackId, refreshHome]);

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
      </Stack>
      <MiniPlayer bottom={tabBarTop + 8} />
      <TabBar />
      {nowPlaying ? <NowPlaying /> : null}
      <Sheets />
      <Toast bottom={tabBarTop + 84} />
    </View>
  );
}
