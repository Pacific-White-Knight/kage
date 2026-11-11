import { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/ui';
import { IDownloadButton } from '@/lib/downloads';
import { useNav } from '@/lib/nav';
import { colors, CHROME_BOTTOM, fonts } from '@/theme';

interface IDetailPageProps {
  /** Large art (square or round), already sized. */
  art: ReactNode;
  kicker: string;
  title: string;
  /** Tappable subtitle (album → artist) or a plain description. */
  sub?: string | null;
  onSub?: () => void;
  meta?: string | null;
  /** Play button state for this page. */
  playState: 'play' | 'pause' | 'resume';
  /** Overrides Play / Resume (e.g. "Continue · 3 of 13" on an audiobook). */
  playLabel?: string;
  onPlay: () => void;
  /** Music pages; Audio library pages have neither. */
  onShuffle?: () => void;
  onRadio?: () => void;
  /** Radios need the server: dimmed offline. */
  radioDisabled?: boolean;
  /** Albums and playlists only. */
  download?: IDownloadButton;
  onMore: () => void;
  rowsTitle?: string;
  children: ReactNode;
  footer?: string | null;
  /** Rows of tiles under the list ("More by", "Similar artists"…). */
  sections?: ReactNode;
}

/** Shared layout for album, artist and playlist pages (design: "All three share one layout"). */
export const DetailPage = (props: IDetailPageProps) => {
  const nav = useNav();
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 24 }}>
        <View style={styles.topBar}>
          <IconButton onPress={nav.back} label="Back"><Icon name="back" size={22} /></IconButton>
          <IconButton onPress={props.onMore} label="More"><Icon name="more" size={20} color={colors.text2} /></IconButton>
        </View>

        <View style={styles.hero}>
          {props.art}
          <View style={{ alignItems: 'center', gap: 8 }}>
            <Text style={styles.kicker}>{props.kicker}</Text>
            <Text style={styles.title}>{props.title}</Text>
            {props.sub ? (
              props.onSub ? (
                <Pressable onPress={props.onSub} hitSlop={6}><Text style={styles.subLink}>{props.sub}</Text></Pressable>
              ) : (
                <Text style={styles.subPlain}>{props.sub}</Text>
              )
            ) : null}
            {props.meta ? <Text style={styles.meta}>{props.meta}</Text> : null}
          </View>
          <View style={styles.buttons}>
            <Pressable onPress={props.onPlay} style={({ pressed }) => [styles.playBtn, pressed && { backgroundColor: colors.accentHover }]}>
              <Icon name={props.playState === 'pause' ? 'pause' : 'play'} size={18} color={colors.onAccent} />
              <Text style={styles.playText} numberOfLines={1}>
                {props.playState === 'pause' ? 'Pause' : props.playLabel ?? (props.playState === 'resume' ? 'Resume' : 'Play')}
              </Text>
            </Pressable>
            {props.onShuffle ? (
              <Pressable
                onPress={props.onShuffle}
                style={({ pressed }) => [styles.squareBtn, pressed && { backgroundColor: colors.surface3 }]}
                accessibilityLabel="Shuffle"
              >
                <Icon name="shuffle" size={18} />
              </Pressable>
            ) : null}
            {props.onRadio ? (
              <Pressable
                onPress={props.onRadio}
                style={({ pressed }) => [styles.squareBtn, props.radioDisabled && { opacity: 0.35 }, pressed && { backgroundColor: colors.surface3 }]}
                accessibilityLabel="Radio"
              >
                <Icon name="radio" size={20} />
              </Pressable>
            ) : null}
            {props.download ? (
              <Pressable
                onPress={props.download.onPress}
                style={({ pressed }) => [styles.squareBtn, pressed && { backgroundColor: colors.surface3 }]}
                accessibilityLabel={props.download.actionLabel}
              >
                {props.download.status === 'none' ? <Icon name="download" size={20} strokeWidth={1.9} /> : null}
                {props.download.status === 'busy' ? (
                  <Text style={[styles.dlPct, { color: props.download.active ? colors.accent : colors.text3 }]}>{props.download.label}</Text>
                ) : null}
                {props.download.status === 'failed' ? <Icon name="failed" size={22} /> : null}
                {props.download.status === 'done' ? <Icon name="downloaded" size={22} /> : null}
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={{ paddingHorizontal: 8, marginTop: 24 }}>
          {props.rowsTitle ? <Text style={styles.rowsTitle}>{props.rowsTitle}</Text> : null}
          {props.children}
          {props.footer ? <Text style={styles.footer}>{props.footer}</Text> : null}
        </View>

        {props.sections}
      </ScrollView>
    </SafeAreaView>
  );
};

export const DetailLoading = ({ error, onRetry }: { error?: string | null; onRetry?: () => void }) => {
  const nav = useNav();
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={[styles.topBar, { paddingTop: 8 }]}>
        <IconButton onPress={nav.back} label="Back"><Icon name="back" size={22} /></IconButton>
      </View>
      <View style={styles.center}>
        {error ? (
          <>
            <Text style={styles.errorText}>{error}</Text>
            {onRetry ? <Pressable onPress={onRetry} hitSlop={8}><Text style={styles.retry}>Try again</Text></Pressable> : null}
          </>
        ) : <ActivityIndicator color={colors.accent} />}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, height: 44 },
  hero: { alignItems: 'center', gap: 18, paddingHorizontal: 20, marginTop: 24 },
  kicker: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 1.1, color: colors.accent },
  title: { fontFamily: fonts.display, fontSize: 30, lineHeight: 33, letterSpacing: -0.6, color: colors.text1, textAlign: 'center' },
  subLink: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.text1 },
  subPlain: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 20, color: colors.text2, textAlign: 'center', maxWidth: 300 },
  meta: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3 },
  buttons: { flexDirection: 'row', gap: 10, width: '100%' },
  playBtn: {
    flex: 1,
    height: 48,
    borderRadius: 8,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playText: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.onAccent },
  dlPct: { fontFamily: fonts.mono, fontSize: 11 },
  squareBtn: { width: 48, height: 48, borderRadius: 8, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  rowsTitle: { fontFamily: fonts.displayMedium, fontSize: 19, color: colors.text1, paddingHorizontal: 12, paddingBottom: 6 },
  footer: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, paddingTop: 14, paddingHorizontal: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32, paddingBottom: CHROME_BOTTOM },
  errorText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, textAlign: 'center' },
  retry: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.accent },
});
