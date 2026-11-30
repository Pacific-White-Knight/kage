import type { ICastMember, IMovieCollection, ITitleScore } from '@media-ninja/shared';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { ReactNode, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';

import { castTone, toneArt } from '@/lib/art';
import { collectionCard, personOpen } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { hueFor } from '@/lib/tone';
import { colors, fonts } from '@/theme';

import { Art } from './Art';
import { BACKDROP_RATIO, HeroBackdrop, heroIsWide } from './HeroBackdrop';
import { BackIcon, StarGlyph } from './icons';
import { IPosterCard, PosterCard, PosterCardSkeleton } from './PosterCard';
import { useToast } from './Toast';
import { SectionHeader, Soon, TextAction } from './ui';

/** Below this width the poster sits above the text instead of beside it. */
export const DETAIL_STACK_WIDTH = 640;

/** The sticky back button over the top of a detail page (its ⋯ is with the header's buttons). */
export const DetailChrome = () => (
  <View style={styles.chrome}>
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.navigate('/'))}
      style={({ pressed }) => [styles.round, pressed && styles.roundPressed]}
      accessibilityRole="button"
      accessibilityLabel="Back"
    >
      <BackIcon />
    </Pressable>
  </View>
);


/**
 * The detail header: backdrop (or its radial placeholder) under the design's two gradients, the
 * 220 px poster (or `art`, `artWidth` wide: an episode's still) with what's under it, and the text
 * column.
 *
 * Backdrop, by the header's shape:
 * - Taller than a full-width 16:9 (portrait): the image keeps its 16:9, full width and pinned to the
 *   top, and fades into the page at its bottom edge. Covering the header would zoom into its middle.
 * - Shorter (a landscape tablet, ~3:1): HeroBackdrop, on the right and fading out under the text.
 */
export const DetailHero = ({ title, backdropUrl, posterUrl, width, belowPoster, art, artWidth, children }: {
  title: string;
  backdropUrl: string | null | undefined;
  posterUrl: string | null | undefined;
  width: number;
  belowPoster?: ReactNode;
  art?: ReactNode;
  artWidth?: number;
  children: ReactNode;
}) => {
  const stacked = width < DETAIL_STACK_WIDTH;
  const posterWidth = art && artWidth ? artWidth : stacked ? 160 : 220;
  const hue = hueFor(title);
  const [heroHeight, setHeroHeight] = useState(0);
  const fullHeight = Math.round(width * BACKDROP_RATIO);
  return (
    <View style={styles.hero} onLayout={(e) => setHeroHeight(Math.round(e.nativeEvent.layout.height))}>
      {backdropUrl && heroIsWide(width, heroHeight) ? (
        <HeroBackdrop url={backdropUrl} width={width} height={heroHeight} hue={hue} />
      ) : backdropUrl ? (
        <View style={[styles.backdrop, { width, height: fullHeight }]}>
          <Art url={backdropUrl} width={width} backdropHue={hue} outline={false} position="top" style={StyleSheet.absoluteFill} />
          <LinearGradient colors={['#0B0B0D00', '#0B0B0D']} locations={[0.55, 1]} style={StyleSheet.absoluteFill} />
        </View>
      ) : (
        <Art url={null} width={width} backdropHue={hue} outline={false} style={StyleSheet.absoluteFill} />
      )}
      <LinearGradient
        colors={['#0B0B0D', '#0B0B0Dd9', '#0B0B0D33']}
        locations={[0, 0.4, 0.8]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient colors={['#0B0B0D', '#0B0B0D00']} locations={[0, 0.5]} start={{ x: 0.5, y: 1 }} end={{ x: 0.5, y: 0 }} style={StyleSheet.absoluteFill} />
      <View style={[styles.heroInner, stacked && styles.heroInnerStacked]}>
        <View style={[styles.posterCol, { width: posterWidth }]}>
          {art ?? (
            <Art url={posterUrl} width={posterWidth} tone={toneArt(hue, 0.36, 0.07)} radius={10} style={[styles.poster, { width: posterWidth, height: posterWidth * 1.5 }]}>
              {posterUrl ? null : <Text style={styles.posterTitle} numberOfLines={5}>{title}</Text>}
            </Art>
          )}
          {belowPoster}
        </View>
        <View style={[styles.textCol, stacked && styles.textColStacked]}>{children}</View>
      </View>
    </View>
  );
};

/** Big title, credit line, meta + rating chip (and `chips`: an episode's quality, HDR). */
export const DetailTitle = ({ title, credit, meta, rating, narrow, chips = [] }: {
  title: string;
  credit: string;
  meta: string[];
  rating: string | null | undefined;
  narrow: boolean;
  chips?: string[];
}) => (
  <>
    <Text style={[styles.title, narrow && styles.titleNarrow]}>{title}</Text>
    {credit ? <Text style={styles.credit}>{credit}</Text> : null}
    <View style={styles.metaRow}>
      {meta.filter(Boolean).map((value) => <Text key={value} style={styles.meta}>{value}</Text>)}
      {rating ? <Text style={styles.ratingChip}>{rating}</Text> : null}
      {chips.map((chip) => <Text key={chip} style={styles.ratingChip}>{chip}</Text>)}
    </View>
  </>
);

/** IMDb score (or TMDB's when there's no IMDb one) and the not-yet-built "Rate" stars. */
export const ScoreRow = ({ scores, score, rate = true }: { scores?: ITitleScore[]; score?: number | null; rate?: boolean }) => {
  const toast = useToast();
  const imdb = scores?.find((row) => row.src === 'IMDb');
  const chip = imdb ? { src: 'IMDb', value: imdb.value, bg: colors.imdb, fg: '#000' }
    : score ? { src: 'TMDB', value: score.toFixed(1), bg: '#3B8F8A', fg: '#FFFFFF' } : null;
  return (
    <View style={styles.scoreRow}>
      {chip ? (
        <>
          <View style={styles.scoreItem}>
            <Text style={[styles.scoreSrc, { backgroundColor: chip.bg, color: chip.fg }]}>{chip.src}</Text>
            <Text style={styles.scoreValue}>{chip.value}</Text>
          </View>
          {rate ? <View style={styles.scoreDivider} /> : null}
        </>
      ) : null}
      {rate ? <Pressable onPress={() => toast('Your ratings are coming soon')} style={styles.rate} accessibilityRole="button" accessibilityLabel="Rate (coming soon)">
        <Text style={styles.rateLabel}>Rate</Text>
        <View style={styles.stars}>
          {[1, 2, 3, 4, 5].map((n) => <View key={n} style={styles.star}><StarGlyph size={22} /></View>)}
        </View>
        <Soon />
      </Pressable> : null}
    </View>
  );
};

export const GenreChips = ({ genres }: { genres: string[] }) => (genres.length ? (
  <View style={styles.genres}>
    {genres.map((genre) => <View key={genre} style={styles.genre}><Text style={styles.genreText}>{genre}</Text></View>)}
  </View>
) : null);

/** A grey 52 px action (Play from start, Trailer, ✓, download). */
export const ActionButton = ({ onPress, label, children, square, style }: {
  onPress: () => void;
  label: string;
  children?: ReactNode;
  square?: boolean;
  style?: StyleProp<ViewStyle>;
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [styles.action, square && styles.actionSquare, pressed && { backgroundColor: '#ffffff2e' }, style]}
    accessibilityRole="button"
    accessibilityLabel={label}
  >
    {children ?? <Text style={styles.actionText}>{label}</Text>}
  </Pressable>
);

export const Synopsis = ({ text, lines = 4 }: { text: string | null | undefined; lines?: number }) => (
  text ? <Text style={styles.synopsis} numberOfLines={lines}>{text}</Text> : null
);

/** Cast (or an episode's guest stars): each card opens the person's page (it needs the server). */
export const CastRow = ({ cast, title = 'Cast' }: { cast: ICastMember[]; title?: string }) => {
  const offline = useOffline();
  const toast = useToast();
  if (!cast.length) return null;
  return (
    <View style={styles.section}>
      <SectionHeader title={title} count={String(cast.length)} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {cast.map((person, index) => {
          const tmdbId = person.id;
          return (
            <Pressable
              key={`${person.name}:${index}`}
              disabled={!tmdbId}
              onPress={() => {
                if (!tmdbId) return;
                if (offline) toast('People pages need a connection to your server');
                else personOpen(tmdbId);
              }}
              style={styles.castCard}
              accessibilityRole={tmdbId ? 'button' : undefined}
              accessibilityLabel={[person.name, person.role].filter(Boolean).join(', ')}
            >
              {({ pressed }) => (
                <>
                  <Art url={person.photoUrl} width={112} tone={castTone(index)} radius={8} style={[styles.castArt, pressed && { opacity: 0.8 }]} />
                  <Text style={styles.castName}>{person.name}</Text>
                  {person.role ? <Text style={styles.castRole}>{person.role}</Text> : null}
                </>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
};

/** Placeholder cards for a row that's loading, at the real cards' size. */
const RowBones = ({ count, collection = false }: { count: number; collection?: boolean }) => (
  <ScrollView
    horizontal
    scrollEnabled={false}
    showsHorizontalScrollIndicator={false}
    contentContainerStyle={[styles.row, collection && styles.collectionRow]}
  >
    {Array.from({ length: count }, (_, index) => <PosterCardSkeleton key={index} width={140} index={index} />)}
  </ScrollView>
);

/** null while loading: the row keeps its place with placeholder cards. */
export const SimilarRow = ({ cards }: { cards: IPosterCard[] | null }) => {
  if (cards && !cards.length) return null;
  return (
    <View style={[styles.section, styles.similar]}>
      <SectionHeader title="More like this" />
      {cards ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {cards.map((card) => <PosterCard key={card.key} card={card} width={140} titleSize={15} />)}
        </ScrollView>
      ) : <RowBones count={6} />}
    </View>
  );
};

const SHOW_MISSING_KEY = 'kage.collection.showMissing.v1';

/** Whether the collection row shows films that aren't in the library (remembered on this device). */
const useShowMissing = () => {
  const [show, setShow] = useState(true);
  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync(SHOW_MISSING_KEY).then((raw) => { if (!cancelled && raw) setShow(raw !== '0'); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const set = (next: boolean) => {
    setShow(next);
    void SecureStore.setItemAsync(SHOW_MISSING_KEY, next ? '1' : '0').catch(() => {});
  };
  return [show, set] as const;
};

/**
 * Movie page: its collection in release order ("The Lord of the Rings Collection", "2 of 3 in
 * library"), this movie outlined. Films not in the library are greyed out and don't open; "Hide
 * missing" leaves them out. While it loads (`collection` undefined), `name` (from the movie)
 * shows the row with placeholder cards.
 */
export const CollectionRow = ({ collection, name }: { collection: IMovieCollection | null | undefined; name?: string | null }) => {
  const [showMissing, setShowMissing] = useShowMissing();
  if (collection === undefined && name) {
    return (
      <View style={styles.section}>
        <SectionHeader title={name} style={styles.collectionHead} />
        <RowBones count={4} collection />
      </View>
    );
  }
  if (!collection) return null;
  const missing = collection.items.length - collection.ownedCount;
  const items = showMissing ? collection.items : collection.items.filter((item) => item.owned);
  if (items.length < 2) return null;
  return (
    <View style={styles.section}>
      <SectionHeader
        style={styles.collectionHead}
        title={collection.name}
        count={`${collection.ownedCount} of ${collection.items.length} in library`}
        right={missing ? (
          <TextAction label={showMissing ? 'Hide missing' : `Show missing (${missing})`} onPress={() => setShowMissing(!showMissing)} />
        ) : null}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, styles.collectionRow]}>
        {items.map((item) => {
          const card = collectionCard(item);
          return <PosterCard key={card.key} card={card} width={140} titleSize={15} />;
        })}
      </ScrollView>
    </View>
  );
};

export const detailStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 4 },
  play: {
    height: 52, paddingHorizontal: 24, borderRadius: 10, backgroundColor: colors.accent, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  playSplit: { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
  playText: { fontFamily: fonts.uiSemi, fontSize: 16, color: colors.onAccent },
  version: {
    height: 52, paddingLeft: 12, paddingRight: 14, borderTopRightRadius: 10, borderBottomRightRadius: 10, backgroundColor: colors.accent,
    borderLeftWidth: 1, borderLeftColor: '#1A120033', flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  versionText: { fontFamily: fonts.monoMedium, fontSize: 12, color: colors.onAccent },
  versionCaret: { fontSize: 10, color: colors.onAccent },
  progressBox: { gap: 8 },
  progressLabel: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  watchedBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  watchedText: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
});

const styles = StyleSheet.create({
  chrome: {
    position: 'absolute', left: 24, right: 24, top: 12, zIndex: 5, flexDirection: 'row', justifyContent: 'space-between',
  },
  round: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#0B0B0Dcc', borderWidth: 1, borderColor: colors.outline,
    alignItems: 'center', justifyContent: 'center',
  },
  roundPressed: { backgroundColor: colors.surface2 },
  hero: { overflow: 'hidden' },
  backdrop: { position: 'absolute', top: 0, left: 0, backgroundColor: colors.bg },
  heroInner: { flexDirection: 'row', alignItems: 'flex-start', gap: 32, paddingTop: 76, paddingHorizontal: 32, paddingBottom: 28 },
  heroInnerStacked: { flexDirection: 'column', gap: 24 },
  posterCol: { gap: 12 },
  poster: {
    justifyContent: 'flex-end', padding: 14,
    elevation: 18, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 30, shadowOffset: { width: 0, height: 24 },
  },
  posterTitle: { fontFamily: fonts.display, fontSize: 20, lineHeight: 20, color: '#ffffffcc' },
  textCol: { flex: 1, minWidth: 0, gap: 14 },
  textColStacked: { flex: 0, alignSelf: 'stretch' },
  title: { fontFamily: fonts.display, fontSize: 48, lineHeight: 50, letterSpacing: -1.44, color: colors.text1 },
  titleNarrow: { fontSize: 36, lineHeight: 38, letterSpacing: -1.08 },
  credit: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, marginTop: -4 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 8, columnGap: 14 },
  meta: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  ratingChip: {
    fontFamily: fonts.mono, fontSize: 12, color: colors.text1, borderWidth: 1, borderColor: colors.text4, borderRadius: 4,
    paddingVertical: 1, paddingHorizontal: 6,
  },
  scoreRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 10, columnGap: 18 },
  scoreItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scoreSrc: {
    fontFamily: fonts.monoMedium, fontSize: 10, letterSpacing: 0.4, paddingVertical: 2, paddingHorizontal: 6, borderRadius: 3, overflow: 'hidden',
  },
  scoreValue: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.text1 },
  scoreDivider: { width: 1, height: 20, backgroundColor: colors.line },
  rate: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rateLabel: { fontFamily: fonts.ui, fontSize: 13, color: colors.text2 },
  stars: { flexDirection: 'row' },
  star: { paddingVertical: 6, paddingHorizontal: 3 },
  genres: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  genre: { height: 30, paddingHorizontal: 10, borderRadius: 4, backgroundColor: '#ffffff14', justifyContent: 'center' },
  genreText: { fontFamily: fonts.ui, fontSize: 13, color: colors.text1 },
  action: { height: 52, paddingHorizontal: 20, borderRadius: 10, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' },
  actionSquare: { width: 52, minWidth: 52, paddingHorizontal: 0 },
  actionText: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  synopsis: { maxWidth: 680, marginTop: 6, fontFamily: fonts.ui, fontSize: 16, lineHeight: 25.6, color: colors.body },
  section: { paddingTop: 32, gap: 14 },
  similar: { paddingBottom: 36 },
  row: { paddingHorizontal: 32, gap: 16 },
  /** Room for the current film's outline. */
  collectionRow: { paddingVertical: 2 },
  /** Tall enough for "Hide missing", so the loading row and the real one line up. */
  collectionHead: { minHeight: 40 },
  castCard: { width: 112 },
  castArt: { width: 112, height: 140 },
  castName: { fontFamily: fonts.uiMedium, fontSize: 13, lineHeight: 17, color: colors.text1, marginTop: 8 },
  castRole: { fontFamily: fonts.ui, fontSize: 12, lineHeight: 16, color: colors.text3, marginTop: 2 },
});
