import { Stack } from 'expo-router';

import { colors } from '@/theme';

export default function AppLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="movie/[id]" />
      <Stack.Screen name="show/[id]" />
      {/* Full screen, no slide-in: the player rotates to landscape as it opens. */}
      <Stack.Screen name="play" options={{ animation: 'fade', contentStyle: { backgroundColor: '#000' } }} />
    </Stack>
  );
}
