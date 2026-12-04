import { Stack, usePathname } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OfflineBanner } from '@/components/OfflineBanner';
import { UpdateBanner } from '@/components/UpdateBanner';
import { useAppUpdate } from '@/lib/app-update';
import { TabBar } from '@/components/TabBar';
import { useChromeHidden } from '@/lib/chrome';
import { ConnectivityProvider, useConnectivity } from '@/lib/connectivity';
import { DownloadsProvider } from '@/lib/downloads';
import { LibraryStateProvider } from '@/lib/library-state';
import { TabKey, tabOfPath } from '@/lib/tabs';
import { colors, TAB_BAR_HEIGHT } from '@/theme';

/**
 * Signed-in shell: one stack (the tabs, detail pages, settings, the player) with the tab bar drawn
 * over its bottom edge and the offline banner above it. Tab roots and detail pages leave room for
 * the bar; the player covers it and hides it.
 */
const Shell = () => {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const { offline } = useConnectivity();
  const pathTab = tabOfPath(pathname);
  // A detail page keeps the tab it was opened from highlighted; Settings highlights none.
  const [lastTab, setLastTab] = useState<TabKey>('home');
  if (pathTab && pathTab !== lastTab) setLastTab(pathTab);
  const inPlayer = pathname === '/play' || pathname === '/trailer';
  // Live TV full screen: the video fills the window from inside its tab.
  const fullscreen = useChromeHidden();
  const bare = inPlayer || fullscreen;
  const update = useAppUpdate();
  const banner = !bare && (offline || update.state.status !== 'none');
  const page = fullscreen
    ? { backgroundColor: '#000', paddingTop: 0, paddingBottom: 0 }
    : { backgroundColor: colors.bg, paddingTop: banner ? 0 : insets.top, paddingBottom: TAB_BAR_HEIGHT + insets.bottom };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {banner ? <View style={{ paddingTop: insets.top }}>{offline ? <OfflineBanner /> : <UpdateBanner update={update} />}</View> : null}
      <Stack screenOptions={{ headerShown: false, contentStyle: page }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="movie/[id]" />
        <Stack.Screen name="movie/tmdb/[tmdbId]" />
        <Stack.Screen name="show/[id]" />
        <Stack.Screen name="show/tmdb/[tmdbId]" />
        <Stack.Screen name="episode/[id]" />
        <Stack.Screen name="person/[id]" />
        <Stack.Screen name="settings" />
        {/* Full screen, no slide-in: the player rotates to landscape as it opens. */}
        <Stack.Screen name="play" options={{ animation: 'fade', contentStyle: { backgroundColor: '#000' } }} />
        <Stack.Screen name="trailer" options={{ animation: 'fade', contentStyle: { backgroundColor: '#000' } }} />
      </Stack>
      {bare ? null : <TabBar active={pathname === '/settings' ? null : pathTab ?? lastTab} />}
    </View>
  );
};

export default function AppLayout() {
  return (
    <ConnectivityProvider>
      <DownloadsProvider>
        <LibraryStateProvider>
          <Shell />
        </LibraryStateProvider>
      </DownloadsProvider>
    </ConnectivityProvider>
  );
}
