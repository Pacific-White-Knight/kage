import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '@/theme';

import type { IVideoSurfaceProps } from './types';

/**
 * iOS / iPadOS: not built yet. Apple's AVPlayer can't open MKV, DTS or PGS subtitles, so this
 * will be mpv (MPVKit) in a native module like modules/kage-player, or AVPlayer with the server
 * remuxing to HLS. Same props and events as the Android VideoSurface.
 */
export const VideoSurface = ({ style, onError }: IVideoSurfaceProps) => {
  useEffect(() => {
    onError?.('Video playback isn’t available on iPhone and iPad yet.', 'NOT_IMPLEMENTED');
  }, [onError]);
  return (
    <View style={[styles.box, style]}>
      <Text style={styles.text}>Video playback isn’t available on iPhone and iPad yet.</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  box: { backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 24 },
  text: { color: colors.text2, fontFamily: fonts.ui, fontSize: 15, textAlign: 'center' },
});
