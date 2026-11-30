import type { IHistoryItem, IVideoHome } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Art } from '@/components/Art';
import { AvatarMenu } from '@/components/AvatarMenu';
import { CONTINUE_CARD_WIDTH, ContinueCard } from '@/components/ContinueCard';
import { HeroBackdrop, heroIsWide } from '@/components/HeroBackdrop';
import { PlayGlyph } from '@/components/icons';
import { ListSheet, SheetRow } from '@/components/ListSheet';
import { PosterCard } from '@/components/PosterCard';
import { useToast } from '@/components/Toast';
import { EmptyBox, LoadState, ProgressLine, SectionHeader, TextAction } from '@/components/ui';
import { movieCard, movieOpen, showCard, showOpen } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { useDownloads } from '@/lib/downloads';
import { usePullRefresh } from '@/lib/hooks';
import { useLibraryFilters } from '@/lib/library-state';
import { downloadedTitles, offlineContinue } from '@/lib/offline-library';
import { useOfflineIndex } from '@/lib/offline-store';
import { watchedSave } from '@/lib/pending-sync';
import { playOpen } from '@/lib/play';
import { useApi } from '@/lib/session';
import { tabGo } from '@/lib/tabs';
import { hueFor } from '@/lib/tone';
import { continueMeta, leftText, minutesText, ratioOf } from '@/lib/video';
import { colors, fonts } from '@/theme';

const LOGO = require('../../assets/images/kage-logo.png');
const LOGO_RATIO = 1138 / 256;
/** The Continue watching hero; on a landscape tablet that's ~3:1, so its backdrop sits on the right (HeroBackdrop). */
const HERO_HEIGHT = 420;

const itemPlay = (item: IHistoryItem, fromStart = false) => {
  if (item.fileId && (item.itemKind === 'movie' || item.itemKind === 'episode')) {
    playOpen({ fileId: item.fileId, itemKind: item.itemKind, itemId: item.itemId, start: fromStart ? 0 : item.playback.positionSeconds });
  } else {
    itemOpen(item);
  }
};

const itemOpen = (item: IHistoryItem) => {
  if (item.itemKind === 'movie') movieOpen(item.itemId);
  else if (item.seriesId) showOpen(item.seriesId);
};

/** "2025 · TV-MA · 52m · 4K · Dolby Vision" */
const heroMeta = (item: IHistoryItem) => [
  item.year ? String(item.year) : '',
  item.rating || '',
  item.runtime ? minutesText(item.runtime) : '',
  item.quality || '',
  item.hdr || '',
].filter(Boolean).join(' · ');

const Logo = () => <Image source={LOGO} style={{ height: 28, width: 28 * LOGO_RATIO }} contentFit="contain" accessibilityLabel="Kage" />;

/**
 * Home: the Continue watching hero, Continue watching, recently added movies and TV. Offline: no
 * hero, and only what's on this tablet (in progress, movies, TV).
 */
export const HomeScreen = () => {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const [, setMovieFilters] = useLibraryFilters('movie');
  const [, setTvFilters] = useLibraryFilters('tv');
  const offline = useOffline();
  const index = useOfflineIndex();
  const { items } = useDownloads();
  const { data, error, refetch } = useQuery({ queryKey: ['home'], queryFn: () => api.home() });
  const pull = usePullRefresh(refetch);
  const [hidden, setHidden] = useState<Record<string, true>>({});
  const [menuItem, setMenuItem] = useState<IHistoryItem | null>(null);
  // The hide request, so an Undo restores only after the server has applied it.
  const pending = useRef<Promise<unknown>>(Promise.resolve());

  // Back from the player: resume points moved.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const local = downloadedTitles(index, items);
  const watching = (offline ? offlineContinue(local.movies, local.shows, items) : data?.continueWatching || [])
    .filter((item) => (item.itemKind === 'movie' || item.itemKind === 'episode') && !hidden[item.id]);
  const hero = offline ? undefined : watching[0];
  const narrow = width < 600;

  const unhide = (id: string) => setHidden((current) => {
    const next = { ...current };
    delete next[id];
    return next;
  });

  const refreshLists = () => {
    void queryClient.invalidateQueries({ queryKey: ['home'] });
    void queryClient.invalidateQueries({ queryKey: ['movies'] });
    void queryClient.invalidateQueries({ queryKey: ['shows'] });
  };

  const restore = (item: IHistoryItem) => {
    unhide(item.id);
    queryClient.setQueryData<IVideoHome>(['home'], (current) => {
      if (!current || current.continueWatching.some((row) => row.itemKind === item.itemKind && row.itemId === item.itemId)) return current;
      return { ...current, continueWatching: [item, ...current.continueWatching] };
    });
    void pending.current
      .then(() => api.progressSave({
        itemKind: item.itemKind,
        itemId: item.itemId,
        positionSeconds: item.playback.positionSeconds,
        durationSeconds: item.playback.durationSeconds,
        watched: false,
      }))
      .then(refreshLists, () => toast('Couldn’t restore it'));
  };

  const hide = (item: IHistoryItem, kind: 'watched' | 'removed') => {
    setMenuItem(null);
    if (offline) {
      if (kind === 'removed') {
        toast('Needs a connection to your server');
        return;
      }
      const itemKind = item.itemKind === 'movie' ? 'movie' : 'episode';
      void watchedSave(api, true, itemKind, item.itemId, true);
      toast(`Marked “${item.title}” as watched`, () => void watchedSave(api, true, itemKind, item.itemId, false));
      return;
    }
    setHidden((current) => ({ ...current, [item.id]: true }));
    const request = kind === 'watched' ? api.watchedSet(item.itemKind, item.itemId, true) : api.historyRemove(item.id);
    pending.current = request.then(() => undefined, () => undefined);
    request.then(refreshLists, (err: unknown) => {
      unhide(item.id);
      toast(err instanceof Error ? err.message : 'Couldn’t update Continue watching');
    });
    toast(
      kind === 'watched' ? `Marked “${item.title}” as watched` : `Removed “${item.title}” from Continue watching`,
      () => restore(item),
    );
  };

  const seeAll = (kind: 'movie' | 'tv') => {
    (kind === 'movie' ? setMovieFilters : setTvFilters)({ sort: 'added', dir: -1 });
    tabGo(kind === 'movie' ? 'movies' : 'tv');
  };

  const menuRows: SheetRow[] = menuItem ? [
    { label: 'Resume', onPress: () => { setMenuItem(null); itemPlay(menuItem); } },
    { label: 'Play from beginning', onPress: () => { setMenuItem(null); itemPlay(menuItem, true); } },
    { label: menuItem.itemKind === 'episode' ? 'Go to show' : 'Go to movie', onPress: () => { setMenuItem(null); itemOpen(menuItem); } },
    { label: menuItem.itemKind === 'episode' ? 'Mark episode as watched' : 'Mark as watched', onPress: () => hide(menuItem, 'watched') },
    { label: 'Remove from Continue watching', danger: true, onPress: () => hide(menuItem, 'removed') },
  ] : [];

  const movies = offline ? local.movies : (data?.recentlyAdded.movies || []).slice(0, 20);
  const shows = offline ? local.shows : (data?.recentlyAdded.series || []).slice(0, 20);

  return (
    <>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        refreshControl={offline ? undefined : (
          <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.surface2} />
        )}
      >
        {hero ? (
          <View style={styles.hero}>
            {heroIsWide(width, HERO_HEIGHT) ? (
              <HeroBackdrop url={hero.backdropUrl || hero.stillUrl} width={width} height={HERO_HEIGHT} hue={hueFor(hero.title)} />
            ) : (
              <Art url={hero.backdropUrl || hero.stillUrl} width={width} backdropHue={hueFor(hero.title)} outline={false} style={StyleSheet.absoluteFill} />
            )}
            <LinearGradient
              colors={['#0B0B0D', '#0B0B0Dcc', '#0B0B0D00']}
              locations={[0, 0.34, 0.72]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />
            <LinearGradient
              colors={['#0B0B0D', '#0B0B0D00']}
              locations={[0, 0.45]}
              start={{ x: 0.5, y: 1 }}
              end={{ x: 0.5, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.heroTop}>
              <Logo />
              <AvatarMenu style={styles.pushRight} />
            </View>
            <View style={styles.heroBody}>
              <Text style={styles.heroKicker}>Continue watching</Text>
              <Text style={[styles.heroTitle, narrow && styles.heroTitleNarrow]} numberOfLines={2}>{hero.title}</Text>
              {hero.itemKind === 'episode' && hero.seasonNumber != null ? (
                <Text style={styles.heroSub} numberOfLines={1}>
                  S{hero.seasonNumber} · E{hero.episodeNumber}{hero.episodeTitle ? ` — ${hero.episodeTitle}` : ''}
                </Text>
              ) : null}
              <Text style={styles.heroMeta} numberOfLines={1}>{heroMeta(hero)}</Text>
              <View style={styles.heroProgress}>
                <ProgressLine ratio={ratioOf(hero.playback)} style={styles.flex} />
                <Text style={styles.heroLeft}>{leftText(hero.playback)}</Text>
              </View>
              <View style={styles.heroButtons}>
                <Pressable
                  onPress={() => itemPlay(hero)}
                  style={({ pressed }) => [styles.resume, pressed && { backgroundColor: colors.accentHover }]}
                  accessibilityRole="button"
                >
                  <PlayGlyph size={14} color={colors.onAccent} />
                  <Text style={styles.resumeText}>Resume</Text>
                </Pressable>
                <Pressable
                  onPress={() => itemOpen(hero)}
                  style={({ pressed }) => [styles.details, pressed && { backgroundColor: '#ffffff2e' }]}
                  accessibilityRole="button"
                >
                  <Text style={styles.detailsText}>{hero.itemKind === 'episode' ? 'Episode details' : 'Movie details'}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.plainTop}>
            <Logo />
            <AvatarMenu style={styles.pushRight} />
          </View>
        )}

        {!data && !offline ? (
          <LoadState error={error ? 'Couldn’t reach your server.' : null} onRetry={() => void refetch()} />
        ) : (
          <>
            <View style={styles.section}>
              <SectionHeader title="Continue watching" count={String(watching.length)} />
              {watching.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.row}
                  snapToInterval={CONTINUE_CARD_WIDTH + 16}
                  snapToAlignment="start"
                  decelerationRate="fast"
                >
                  {watching.map((item) => (
                    <ContinueCard
                      key={item.id}
                      item={item}
                      onPlay={() => itemPlay(item)}
                      onOpen={() => itemOpen(item)}
                      onMore={() => setMenuItem(item)}
                    />
                  ))}
                </ScrollView>
              ) : (
                <View style={styles.pad}>
                  <EmptyBox>
                    <Text style={styles.emptyText}>
                      {offline ? 'Nothing in progress is on this tablet.' : 'Nothing in progress. Start something and it shows up here.'}
                    </Text>
                  </EmptyBox>
                </View>
              )}
            </View>

            <View style={styles.section}>
              <SectionHeader title={offline ? 'Movies on this tablet' : 'Recently added movies'} right={<TextAction label="See all" onPress={() => seeAll('movie')} />} />
              {movies.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                  {movies.map((movie) => <PosterCard key={movie.id} card={movieCard(movie)} width={156} />)}
                </ScrollView>
              ) : (
                <View style={styles.pad}>
                  <EmptyBox><Text style={styles.emptyText}>{offline ? 'No movies on this tablet.' : 'No movies in your library yet.'}</Text></EmptyBox>
                </View>
              )}
            </View>

            <View style={styles.section}>
              <SectionHeader title={offline ? 'TV on this tablet' : 'Recently added TV'} right={<TextAction label="See all" onPress={() => seeAll('tv')} />} />
              {shows.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
                  {shows.map((show) => <PosterCard key={show.id} card={showCard(show)} width={156} />)}
                </ScrollView>
              ) : (
                <View style={styles.pad}>
                  <EmptyBox><Text style={styles.emptyText}>{offline ? 'No shows on this tablet.' : 'No shows in your library yet.'}</Text></EmptyBox>
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>

      <ListSheet
        visible={!!menuItem}
        title={menuItem?.title || ''}
        sub={menuItem ? continueMeta(menuItem) : undefined}
        rows={menuRows}
        onClose={() => setMenuItem(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { gap: 36, paddingBottom: 36 },
  flex: { flex: 1 },
  pushRight: { marginLeft: 'auto' },
  hero: { height: HERO_HEIGHT, overflow: 'hidden' },
  heroTop: { position: 'absolute', left: 32, right: 24, top: 12, flexDirection: 'row', alignItems: 'center' },
  heroBody: { position: 'absolute', left: 32, right: 32, bottom: 28 },
  heroKicker: { fontFamily: fonts.mono, fontSize: 12, color: colors.accent, letterSpacing: 0.96, textTransform: 'uppercase', marginBottom: 12 },
  heroTitle: { fontFamily: fonts.display, fontSize: 64, lineHeight: 64, letterSpacing: -1.92, color: colors.text1, marginBottom: 12 },
  heroTitleNarrow: { fontSize: 44, lineHeight: 44, letterSpacing: -1.32 },
  heroSub: { fontFamily: fonts.ui, fontSize: 16, color: colors.text1, marginBottom: 6 },
  heroMeta: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2, marginBottom: 20 },
  heroProgress: { flexDirection: 'row', alignItems: 'center', gap: 14, maxWidth: 420, marginBottom: 24 },
  heroLeft: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  heroButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  resume: {
    height: 52, paddingHorizontal: 26, borderRadius: 10, backgroundColor: colors.accent, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  resumeText: { fontFamily: fonts.uiSemi, fontSize: 16, color: colors.onAccent },
  details: { height: 52, paddingHorizontal: 22, borderRadius: 10, backgroundColor: '#ffffff1f', justifyContent: 'center' },
  detailsText: { fontFamily: fonts.uiMedium, fontSize: 16, color: colors.text1 },
  plainTop: { flexDirection: 'row', alignItems: 'center', paddingTop: 12, paddingRight: 24, paddingLeft: 32 },
  section: { gap: 14 },
  row: { paddingHorizontal: 32, gap: 16 },
  pad: { paddingHorizontal: 32 },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, color: colors.text3, textAlign: 'center' },
});
