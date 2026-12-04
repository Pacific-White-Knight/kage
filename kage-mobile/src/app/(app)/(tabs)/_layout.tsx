import { Tabs } from 'expo-router/js-tabs';

import { colors } from '@/theme';

/** The six tab roots. Their bar is drawn by the (app) layout so it also shows on detail pages. */
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={() => null}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="movies" />
      <Tabs.Screen name="tv" />
      <Tabs.Screen name="live" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="downloads" />
    </Tabs>
  );
}
