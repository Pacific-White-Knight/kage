import RNMaskedView from '@react-native-masked-view/masked-view';
import { useQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { ComponentRef, ComponentType, ReactElement, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleProp, StyleSheet, Text, View, ViewProps, ViewStyle } from 'react-native';

import { useLibrary } from '@/lib/data';
import { usePlayer, useProgress } from '@/lib/player';
import { useApi } from '@/lib/session';
import { colors, fonts } from '@/theme';

/** The library's class typings predate React 19's JSX types; the component itself is fine. */
const MaskedView = RNMaskedView as unknown as ComponentType<{
  style?: StyleProp<ViewStyle>;
  maskElement: ReactElement;
  onLayout?: ViewProps['onLayout'];
  children: ReactNode;
}>;

/** Light each line up a little before it's sung, so you can read it in time. */
const LEAD_S = 0.5;

interface ILyricsProps {
  trackId: string;
  artist: string | null;
  /** From the genre tag; used when nothing is found. */
  instrumentalGenre: boolean;
}

/** Shown when there's nothing to scroll: the design's "No lyrics yet" / "Instrumental". */
const Empty = ({ title, text }: { title: string; text: string }) => (
  <View style={styles.empty}>
    <Text style={styles.emptyTitle}>{title}</Text>
    <Text style={styles.emptyText}>{text}</Text>
  </View>
);

/**
 * Now Playing's lyrics mode: time-synced lines that follow the music (current line bright,
 * tap a line to jump there); plain lyrics just scroll. Fetched from the server (file tags or LRCLIB).
 */
export const Lyrics = ({ trackId, artist, instrumentalGenre }: ILyricsProps) => {
  const api = useApi();
  const player = usePlayer();
  const { offline } = useLibrary();
  const { positionMs } = useProgress();
  const { data, isLoading } = useQuery({
    queryKey: ['lyrics', trackId],
    queryFn: () => api.lyrics(trackId),
    enabled: !offline,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
  });
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<number[]>([]);
  const [height, setHeight] = useState(0);
  const lines = useMemo(() => data?.lines ?? [], [data]);

  // The engine reports the position once a second; estimate it in between (last report + time
  // since, while playing) so each line lights up on time instead of up to a second late.
  const [current, setCurrent] = useState(-1);
  const anchor = useRef({ positionMs: 0, at: 0 });
  useEffect(() => { anchor.current = { positionMs, at: Date.now() }; }, [positionMs]);
  const playing = player.isPlaying;
  useEffect(() => {
    const tick = () => {
      const { positionMs: base, at } = anchor.current;
      const t = (base + (playing ? Date.now() - at : 0)) / 1000;
      let index = -1;
      for (let i = 0; i < lines.length; i += 1) if (lines[i].t <= t + LEAD_S) index = i;
      setCurrent(index);
    };
    tick();
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [lines, playing]);

  // Keep the current line about a third of the way down.
  useEffect(() => {
    if (current < 0 || !height) return;
    const y = offsets.current[current];
    if (y != null) scroll.current?.scrollTo({ y: Math.max(0, y - height * 0.38), animated: true });
  }, [current, height]);

  if (isLoading) return <ActivityIndicator color={colors.accent} />;
  if (!data || (!lines.length && !data.plain)) {
    if (data?.instrumental || instrumentalGenre) {
      return <Empty title="Instrumental" text={`${artist || 'This artist'} doesn’t sing on this one. Try the visualizer.`} />;
    }
    return (
      <Empty
        title="No lyrics yet"
        text={offline ? 'Lyrics need a connection to your server.' : 'Lyrics for this track haven’t been matched in your library.'}
      />
    );
  }

  return (
    // The text itself fades out at the edges (the design's CSS mask), so the tinted background
    // shows through instead of a dark band.
    <MaskedView
      style={styles.wrap}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      maskElement={(
        <LinearGradient
          colors={['transparent', '#000', '#000', 'transparent']}
          locations={[0, 0.16, 0.78, 1]}
          style={StyleSheet.absoluteFill}
        />
      )}
    >
      <ScrollView ref={scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingVertical: height * 0.4 }}>
        {lines.length ? lines.map((line, i) => (
          <Pressable
            key={`${line.t}-${i}`}
            onLayout={(e) => { offsets.current[i] = e.nativeEvent.layout.y; }}
            onPress={() => player.seekTo(Math.round(line.t * 1000))}
          >
            <Text style={[styles.line, { color: i === current ? colors.text1 : colors.text3 }]}>{line.text}</Text>
          </Pressable>
        )) : (
          <Text style={[styles.line, styles.plain]}>{data.plain}</Text>
        )}
      </ScrollView>
    </MaskedView>
  );
};

const styles = StyleSheet.create({
  wrap: { width: '100%', height: '100%' },
  line: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, letterSpacing: -0.2, paddingVertical: 7 },
  plain: { color: colors.text2, fontSize: 18, lineHeight: 25 },
  empty: { alignItems: 'center', gap: 10 },
  emptyTitle: { fontFamily: fonts.display, fontSize: 24, color: colors.text1 },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text2, textAlign: 'center', maxWidth: 240 },
});
