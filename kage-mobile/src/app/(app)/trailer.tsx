import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { useSession } from '@/lib/session';
import { BackIcon } from '@/player/icons';
import { CircleBtn, NinjaEqLoader } from '@/player/parts';
import { colors, fonts } from '@/theme';

/** Same check as the server's: a YouTube id and nothing else. */
const KEY = /^[A-Za-z0-9_-]{6,20}$/;

const errorText = (code?: number) => (
  code === 101 || code === 150
    ? "The studio doesn't allow this trailer to play outside YouTube."
    : 'This trailer is no longer available here.'
);

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

/**
 * A YouTube trailer, full screen. The WebView loads the server's trailer page
 * (`/api/trailer-embed`), not YouTube directly: YouTube's embed won't play without a real http
 * page address. Goes back when the trailer ends; offers the YouTube app when the studio blocks
 * embedding.
 */
export default function TrailerScreen() {
  const { key, title } = useLocalSearchParams<{ key?: string; title?: string }>();
  const { state } = useSession();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<{ code?: number } | null>(null);
  const serverUrl = state.status === 'signedIn' ? state.serverUrl : null;
  const valid = Boolean(key && KEY.test(key));
  const page = serverUrl && valid ? `${serverUrl}/api/trailer-embed?v=${key}` : null;
  const watchUrl = `https://www.youtube.com/watch?v=${key}`;

  const onMessage = (e: WebViewMessageEvent) => {
    let row: { source?: string; event?: string; code?: number } | null = null;
    try {
      row = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (row?.source !== 'kage-trailer') return;
    if (row.event === 'error') setFailed({ code: row.code });
    else if (row.event === 'ended') leave();
  };

  return (
    <View style={styles.screen}>
      <StatusBar hidden />
      {page && !failed ? (
        <WebView
          source={{ uri: page }}
          style={styles.web}
          containerStyle={styles.web}
          onMessage={onMessage}
          onLoadEnd={() => setLoading(false)}
          onError={() => setFailed({})}
          onHttpError={() => setFailed({})}
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          allowsFullscreenVideo
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          // Only the trailer page itself; YouTube's own links ("Watch on YouTube") go to the app.
          onShouldStartLoadWithRequest={(req) => {
            if (!req.isTopFrame || req.url.startsWith(`${serverUrl}/api/trailer-embed`)) return true;
            if (/^https?:\/\//i.test(req.url)) void Linking.openURL(req.url);
            return false;
          }}
        />
      ) : (
        <View style={styles.center}>
          <Text style={styles.message}>{page ? errorText(failed?.code) : 'This trailer can’t be played.'}</Text>
          {valid ? (
            <Pressable style={styles.button} onPress={() => { void Linking.openURL(watchUrl); }}>
              <Text style={styles.buttonText}>Open in YouTube</Text>
            </Pressable>
          ) : null}
        </View>
      )}
      {loading && page && !failed ? (
        <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none"><NinjaEqLoader /></View>
      ) : null}
      <View style={[styles.top, { top: insets.top + 12, left: insets.left + 16 }]}>
        <CircleBtn label={title ? `Close ${title} trailer` : 'Close trailer'} onPress={leave}><BackIcon size={24} /></CircleBtn>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  web: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: 32 },
  message: { color: colors.text2, fontFamily: fonts.ui, fontSize: 16, textAlign: 'center', maxWidth: 440 },
  button: { height: 48, paddingHorizontal: 22, borderRadius: 10, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.bg, fontFamily: fonts.uiSemi, fontSize: 15 },
  top: { position: 'absolute' },
});
