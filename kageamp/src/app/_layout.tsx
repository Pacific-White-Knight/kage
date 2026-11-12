import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ConnectionProvider } from '@/lib/connection';
import { LibraryProvider } from '@/lib/data';
import { LibraryViewProvider } from '@/lib/library-view';
import { PlayerProvider } from '@/lib/player';
import { SessionProvider, useSession } from '@/lib/session';
import { UiProvider } from '@/lib/ui';
import { colors } from '@/theme';

void SplashScreen.preventAutoHideAsync();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.bg,
    card: colors.bg,
    border: colors.line,
    primary: colors.accent,
    text: colors.text1,
  },
};

const RootStack = () => {
  const { state } = useSession();
  const signedIn = state.status === 'signedIn';

  useEffect(() => {
    if (state.status !== 'loading') void SplashScreen.hideAsync();
  }, [state.status]);

  if (state.status === 'loading') return null;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="connect" />
      </Stack.Protected>
    </Stack>
  );
};

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
  }));
  return (
    <SafeAreaProvider>
      <ThemeProvider value={theme}>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <ConnectionProvider>
              <LibraryProvider>
                <PlayerProvider>
                  <UiProvider>
                    <LibraryViewProvider>
                      <StatusBar style="light" />
                      <RootStack />
                    </LibraryViewProvider>
                  </UiProvider>
                </PlayerProvider>
              </LibraryProvider>
            </ConnectionProvider>
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
