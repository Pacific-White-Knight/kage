import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavigationBar } from 'expo-navigation-bar';
import { router, useLocalSearchParams } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { audioMimeName } from '@/lib/play';
import { useApi } from '@/lib/session';
import { IVideoProgress, IVideoTrack } from '@/player/types';
import { VideoSurface } from '@/player/VideoSurface';
import { colors, fonts } from '@/theme';

/** Saved this often while playing (seconds), and always on leaving. */
const SAVE_EVERY = 10;

/**
 * Full-screen player, landscape. Direct play: the phone streams the original file
 * (/api/stream/<fileId>) and decodes it itself; the server converts nothing.
 */
export default function PlayScreen() {
  const params = useLocalSearchParams<{ fileId: string; itemKind?: string; itemId?: string; start?: string }>();
  const api = useApi();
  const queryClient = useQueryClient();
  const [paused, setPaused] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const clock = useRef({ position: 0, duration: 0, saved: 0 });

  const { data: playback, error } = useQuery({
    queryKey: ['playback', params.fileId],
    queryFn: () => api.videoPlayback(params.fileId),
    staleTime: 0,
    gcTime: 0,
  });

  // What the resume point belongs to: from the caller, else from the file itself.
  const file = playback?.file;
  const itemKind = params.itemKind === 'movie' || params.itemKind === 'episode' ? params.itemKind
    : file?.movieId ? 'movie' : file?.episodeId ? 'episode' : null;
  const itemId = params.itemId || file?.movieId || file?.episodeId || null;

  const source = useMemo(() => (playback ? {
    uri: api.absolute(playback.url),
    headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined,
    startSeconds: Number(params.start) || 0,
  } : null), [playback, api, params.start]);

  const save = (force = false): Promise<unknown> => {
    const { position, duration, saved } = clock.current;
    if (!itemKind || !itemId || !duration || position < 5) return Promise.resolve();
    if (!force && Math.abs(position - saved) < SAVE_EVERY) return Promise.resolve();
    clock.current.saved = position;
    return api.progressSave({ itemKind, itemId, positionSeconds: position, durationSeconds: duration }).catch(() => {});
  };
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });

  useEffect(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    // Leaving the app pauses (no background video yet) and saves the spot.
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setPaused(true);
        void saveRef.current(true);
      }
    });
    return () => {
      sub.remove();
      // The page underneath refetches on focus, before this save lands: refresh it again after.
      void saveRef.current(true).then(() => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'playback' }));
      void ScreenOrientation.unlockAsync();
    };
  }, [queryClient]);

  const onProgress = (progress: IVideoProgress) => {
    clock.current.position = progress.positionSeconds;
    if (progress.durationSeconds) clock.current.duration = progress.durationSeconds;
    save();
  };

  const onTracks = (tracks: IVideoTrack[]) => {
    const audio = tracks.filter((track) => track.type === 'audio');
    if (audio.length && !audio.some((track) => track.supported)) {
      // Direct play's one real gap on phones; the fix is the server converting just the audio.
      setNotice(`This file’s audio (${audioMimeName(audio[0].mimeType)}) can’t play on this phone yet, so there’s no sound.`);
    }
  };

  const onEnded = () => {
    clock.current.position = clock.current.duration;
    void saveRef.current(true);
    router.back();
  };

  return (
    <View style={styles.screen}>
      <StatusBar hidden />
      <NavigationBar hidden />
      {error ? (
        <View style={styles.center}>
          <Text style={styles.noticeText}>Couldn’t start playback: {error.message}</Text>
          <Pressable onPress={() => router.back()} style={styles.button}><Text style={styles.buttonText}>Back</Text></Pressable>
        </View>
      ) : !source ? (
        <View style={styles.center}><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <VideoSurface
          style={StyleSheet.absoluteFill}
          source={source}
          paused={paused}
          onStatus={(status, isPlaying) => {
            if (status === 'ended') onEnded();
            // Play pressed on the player's own controls: keep `paused` in step, so the next
            // background pause is a real change of the prop.
            else if (isPlaying) setPaused(false);
          }}
          onProgress={onProgress}
          onTracks={onTracks}
          onError={(message) => setNotice(`Playback failed: ${message}`)}
        />
      )}
      {notice ? (
        <View style={styles.notice} pointerEvents="box-none">
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable onPress={() => setNotice(null)} hitSlop={8}><Text style={styles.dismiss}>OK</Text></Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  notice: {
    position: 'absolute', top: 16, left: 48, right: 48, flexDirection: 'row', alignItems: 'center', gap: 16,
    paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10, backgroundColor: '#141417ee',
  },
  noticeText: { flex: 1, fontFamily: fonts.ui, fontSize: 14, color: colors.text1, textAlign: 'left' },
  dismiss: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.accent },
  button: { paddingHorizontal: 18, height: 40, borderRadius: 20, backgroundColor: colors.surface2, justifyContent: 'center' },
  buttonText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
});
