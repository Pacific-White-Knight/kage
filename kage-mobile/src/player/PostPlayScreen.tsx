import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { hueFor, oklch } from '@/lib/tone';
import { fonts } from '@/theme';

import { BackIcon, PlayIcon, ReplayIcon } from './icons';
import { Art, P, SwitchTrack } from './parts';

export interface IPostPlayRow {
  id: string;
  title: string;
  meta: string;
  imageUrl?: string | null;
  onPick: () => void;
}

interface IPostPlayProps {
  finishedTag: string;
  finishedLabel: string;
  onBack: () => void;
  onReplay: () => void;
  kicker: string;
  title: string;
  meta: string;
  synopsis?: string | null;
  imageUrl?: string | null;
  playLabel: string;
  secondaryLabel: string;
  onSecondary: () => void;
  onPlay: () => void;
  counting: boolean;
  countLeft: number;
  countTotal?: number;
  autoplayOn: boolean;
  autoplayLabel: string;
  autoplaySub: string;
  onToggleAutoplay: () => void;
  rowTitle: string;
  rows: IPostPlayRow[];
  /** Movies: 2:3 posters; episodes and shows: 16:9 stills. */
  posters?: boolean;
}

const RING = 257.6;

/** End of a title: what's next, with a 10 s autoplay countdown (desktop PostPlayScreen). */
export const PostPlayScreen = (props: IPostPlayProps) => {
  const {
    finishedTag, finishedLabel, onBack, onReplay, kicker, title, meta, synopsis, imageUrl, playLabel,
    secondaryLabel, onSecondary, onPlay, counting, countLeft, countTotal = 10, autoplayOn, autoplayLabel,
    autoplaySub, onToggleAutoplay, rowTitle, rows, posters = false,
  } = props;
  const { width, height } = useWindowDimensions();
  const offset = RING * (1 - Math.max(0, countLeft) / countTotal);
  const fill = counting ? `${((countTotal - countLeft) / countTotal) * 100}%` as const : '0%' as const;
  // Side by side when there's room (landscape, tablets); stacked on a portrait phone.
  const wide = width >= 640;
  const artWidth = posters ? Math.min(240, height * 0.45, width * 0.3) : Math.min(560, wide ? width * 0.42 : width - 48);
  const h = hueFor(title);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: P.bg, zIndex: 40 }]}>
      <LinearGradient
        pointerEvents="none"
        colors={[`${oklch(0.30, 0.06, h)}73`, 'transparent']}
        start={{ x: 0.3, y: 0.4 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={styles.top}>
          <Pressable onPress={onBack} style={styles.back} accessibilityLabel="Back"><BackIcon /></Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.finishedTag}>{finishedTag}</Text>
            <Text style={styles.finishedLabel} numberOfLines={1}>{finishedLabel}</Text>
          </View>
          <Pressable onPress={onReplay} style={({ pressed }) => [styles.replay, pressed && { backgroundColor: '#ffffff14' }]}>
            <ReplayIcon />
            <Text style={styles.replayText}>Replay</Text>
          </Pressable>
        </View>

        <View style={[styles.body, { flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'stretch' }]}>
          <Pressable onPress={onPlay}>
            <Art
              url={imageUrl}
              title={title}
              width={artWidth}
              style={[styles.art, { width: artWidth, aspectRatio: posters ? 2 / 3 : 16 / 9 }]}
            >
              <View style={styles.playCenter}>
                <View style={styles.playDisc}>
                  {counting ? (
                    <Svg width={88} height={88} viewBox="0 0 88 88" style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}>
                      <Circle cx={44} cy={44} r={41} fill="none" stroke="#ffffff26" strokeWidth={3} />
                      <Circle cx={44} cy={44} r={41} fill="none" stroke={P.accent} strokeWidth={3} strokeLinecap="round" strokeDasharray={`${RING}`} strokeDashoffset={offset} />
                    </Svg>
                  ) : null}
                  <View style={{ marginLeft: 4 }}><PlayIcon color={P.ink} size={30} /></View>
                </View>
              </View>
            </Art>
          </Pressable>

          <View style={{ flex: wide ? 1 : undefined, minWidth: 0, gap: 20 }}>
            <View style={{ gap: 10 }}>
              <Text style={styles.kicker}>{kicker}</Text>
              <Text style={styles.title}>{title}</Text>
              {meta ? <Text style={styles.meta}>{meta}</Text> : null}
              {synopsis ? <Text style={styles.synopsis} numberOfLines={4}>{synopsis}</Text> : null}
            </View>
            <View style={styles.buttons}>
              <Pressable onPress={onPlay} style={({ pressed }) => [styles.primary, pressed && { backgroundColor: '#F2D07F' }]}>
                <View style={[styles.primaryFill, { width: fill }]} />
                <Text style={styles.primaryText}>{playLabel}</Text>
              </Pressable>
              <Pressable onPress={onSecondary} style={({ pressed }) => [styles.secondary, pressed && { backgroundColor: '#ffffff2e' }]}>
                <Text style={styles.secondaryText}>{secondaryLabel}</Text>
              </Pressable>
            </View>
            <Pressable onPress={onToggleAutoplay} style={styles.autoplay}>
              <SwitchTrack on={autoplayOn} />
              <View style={{ gap: 2 }}>
                <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: P.ink }}>{autoplayLabel}</Text>
                <Text style={{ fontFamily: fonts.mono, fontSize: 11, color: P.text3 }}>{autoplaySub}</Text>
              </View>
            </Pressable>
          </View>
        </View>

        {rows.length ? (
          <View style={{ gap: 16, marginTop: 8 }}>
            <Text style={[styles.rowTitle, { paddingHorizontal: 48 }]}>{rowTitle.toUpperCase()}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingHorizontal: 48 }}>
              {rows.map((row) => (
                <Pressable key={row.id} onPress={row.onPick} style={{ width: posters ? 140 : 220, gap: 10 }}>
                  <Art url={row.imageUrl} title={row.title} width={posters ? 140 : 220} style={{ borderRadius: 8, aspectRatio: posters ? 2 / 3 : 16 / 9 }} />
                  <View>
                    <Text style={styles.rowItemTitle} numberOfLines={1}>{row.title}</Text>
                    <Text style={styles.rowItemMeta} numberOfLines={1}>{row.meta}</Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 32, paddingVertical: 24 },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  finishedTag: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.9, color: P.success },
  finishedLabel: { fontFamily: fonts.ui, fontSize: 15, color: P.ink2 },
  replay: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 20, borderWidth: 1, borderColor: P.line, paddingLeft: 12, paddingRight: 16 },
  replayText: { fontFamily: fonts.uiMedium, fontSize: 14, color: P.ink },
  body: { gap: 40, paddingHorizontal: 48, paddingTop: 16, paddingBottom: 48 },
  art: { borderRadius: 12, elevation: 20, shadowColor: '#000', shadowOpacity: 0.7, shadowRadius: 40, shadowOffset: { width: 0, height: 30 } },
  playCenter: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  playDisc: { width: 88, height: 88, borderRadius: 44, backgroundColor: '#0B0B0D99', alignItems: 'center', justifyContent: 'center' },
  kicker: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 1, color: P.accent },
  title: { fontFamily: fonts.display, fontSize: 40, lineHeight: 42, letterSpacing: -0.8, color: P.ink },
  meta: { fontFamily: fonts.mono, fontSize: 13, color: P.text2 },
  synopsis: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 24, color: P.ink2, maxWidth: 560, marginTop: 4 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  primary: { height: 48, minWidth: 180, borderRadius: 8, backgroundColor: P.accent, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  primaryFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#00000026' },
  primaryText: { fontFamily: fonts.uiSemi, fontSize: 15, color: P.accentOn },
  secondary: { height: 48, borderRadius: 8, backgroundColor: '#ffffff1f', paddingHorizontal: 20, justifyContent: 'center' },
  secondaryText: { fontFamily: fonts.uiMedium, fontSize: 15, color: P.ink },
  autoplay: { flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'flex-start' },
  rowTitle: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.9, color: P.text3 },
  rowItemTitle: { fontFamily: fonts.uiMedium, fontSize: 14, color: P.ink },
  rowItemMeta: { fontFamily: fonts.mono, fontSize: 11, color: P.text3 },
});
