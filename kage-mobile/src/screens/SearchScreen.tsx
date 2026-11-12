import type { IMovieCard, ISearchItem, ISeriesCard } from '@media-ninja/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';

import { Art } from '@/components/Art';
import { SearchIcon } from '@/components/icons';
import { IPosterCard, PosterCard } from '@/components/PosterCard';
import { TextAction } from '@/components/ui';
import { castTone, toneArt } from '@/lib/art';
import { movieCard, movieOpen, showCard, showOpen } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { useDownloads } from '@/lib/downloads';
import { downloadedTitles, offlineGenres, offlinePerson, offlineSearch } from '@/lib/offline-library';
import { useOfflineIndex } from '@/lib/offline-store';
import { useRecentSearches } from '@/lib/recent-searches';
import { useApi } from '@/lib/session';
import { colors, fonts } from '@/theme';

const PAD = 32;

/** CSS `repeat(auto-fill, minmax(min, 1fr))` item width. */
const gridWidth = (width: number, min: number, gap: number) => {
  const avail = width - PAD * 2;
  const cols = Math.max(1, Math.floor((avail + gap) / (min + gap)));
  return Math.floor((avail - gap * (cols - 1)) / cols);
};

const Label = ({ children }: { children: string }) => <Text style={styles.label}>{children.toUpperCase()}</Text>;

/**
 * Search: the search box, recent searches, genre tiles, then People / Movies / TV results. Offline
 * it searches what's on this tablet (titles, genres, directors and cast).
 */
export const SearchScreen = () => {
  const api = useApi();
  const offline = useOffline();
  const index = useOfflineIndex();
  const { items } = useDownloads();
  const local = downloadedTitles(index, items);
  const { width } = useWindowDimensions();
  const { recent, remember } = useRecentSearches();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [person, setPerson] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);

  const shows = useQuery({ queryKey: ['shows'], queryFn: () => api.shows() });
  const movieFacets = useQuery({ queryKey: ['movies', 'facets'], queryFn: () => api.moviesBrowse({ limit: 1, facets: true }) });
  const quick = useQuery({
    queryKey: ['search', term],
    queryFn: () => api.searchQuick(term),
    enabled: term.length > 0 && !person,
    placeholderData: keepPreviousData,
  });
  const personTitles = useQuery({ queryKey: ['person', person], queryFn: () => api.searchPerson(person || ''), enabled: !!person });

  // Genre tiles: movie facet counts plus shows with the genre (offline: the downloaded titles).
  const genreCounts = offline ? offlineGenres(local.movies, local.shows) : new Map<string, number>();
  if (!offline) {
    for (const row of movieFacets.data?.facets?.genres || []) genreCounts.set(row.value, row.n);
    for (const show of shows.data || []) {
      for (const genre of show.genres || []) genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
    }
  }
  const genres = [...genreCounts.keys()].sort((a, b) => a.localeCompare(b));
  const genre = genres.find((name) => name.toLowerCase() === term.toLowerCase()) || null;
  const genreMovies = useQuery({
    queryKey: ['movies', 'genre', genre],
    queryFn: () => api.moviesBrowse({ genres: [genre || ''], sort: 'title', dir: 'asc', limit: 500 }),
    enabled: !!genre && !person,
  });

  const showsById = new Map((shows.data || []).map((show) => [show.id, show]));
  const open = (go: () => void) => () => {
    remember(person || q);
    Keyboard.dismiss();
    go();
  };
  const movieFromItem = (item: ISearchItem): IPosterCard => ({
    key: `m:${item.id}`, title: item.title, sub: item.meta, url: item.imageUrl, onPress: open(() => movieOpen(item.id)),
  });
  const showFromItem = (item: ISearchItem): IPosterCard => {
    const known = showsById.get(item.id);
    if (known) return { ...showCard(known), onPress: open(() => showOpen(item.id)) };
    return { key: `s:${item.id}`, title: item.title, sub: item.meta, url: item.imageUrl, onPress: open(() => showOpen(item.id)) };
  };
  const fromMovie = (movie: IMovieCard) => ({ ...movieCard(movie), onPress: open(() => movieOpen(movie.id)) });
  const fromShow = (show: ISeriesCard) => ({ ...showCard(show), onPress: open(() => showOpen(show.id)) });

  let people: ISearchItem[] = [];
  let movieCards: IPosterCard[] = [];
  let showCards: IPosterCard[] = [];
  let movieTotal = 0;
  let showTotal = 0;
  let loading = false;
  if (offline) {
    const found = person ? { ...offlinePerson(person, local.movies, local.shows), people: [] } : offlineSearch(term, local.movies, local.shows);
    people = found.people;
    movieCards = found.movies.map(fromMovie);
    showCards = found.shows.map(fromShow);
    movieTotal = movieCards.length;
    showTotal = showCards.length;
  } else if (person) {
    movieCards = (personTitles.data?.movies || []).map(fromMovie);
    showCards = (personTitles.data?.series || []).map(fromShow);
    movieTotal = movieCards.length;
    showTotal = showCards.length;
    loading = personTitles.isPending;
  } else if (term) {
    const result = quick.data;
    people = result?.people.items || [];
    movieCards = (result?.movies.items || []).map(movieFromItem);
    showCards = (result?.shows.items || []).map(showFromItem);
    movieTotal = result?.movies.total || 0;
    showTotal = result?.shows.total || 0;
    if (genre) {
      const seen = new Set(movieCards.map((card) => card.key));
      const extraMovies = (genreMovies.data?.items || []).map(fromMovie).filter((card) => !seen.has(card.key));
      const seenShows = new Set(showCards.map((card) => card.key));
      const extraShows = (shows.data || []).filter((show) => (show.genres || []).includes(genre)).map(fromShow)
        .filter((card) => !seenShows.has(card.key));
      movieCards = [...movieCards, ...extraMovies];
      showCards = [...showCards, ...extraShows];
      movieTotal += extraMovies.length;
      showTotal += extraShows.length;
    }
    loading = quick.isPending || (!!genre && genreMovies.isPending);
  }
  const hasQuery = !!q.trim() || !!person;
  // While typing, the last results stay up; "No results" waits for the search to catch up.
  const settled = !!person || (q.trim() === term && (offline || !quick.isPlaceholderData));
  const none = settled && !loading && !people.length && !movieCards.length && !showCards.length;
  const posterWidth = gridWidth(width, 148, 16);
  const tileWidth = gridWidth(width, 200, 12);

  const pick = (value: string) => {
    setPerson(null);
    setQ(value);
    setTerm(value);
    Keyboard.dismiss();
  };
  const clear = () => {
    setPerson(null);
    setQ('');
    setTerm('');
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.top}>
        <Text style={styles.title}>Search</Text>
        <View style={[styles.box, focused && { borderColor: colors.accent }]}>
          <SearchIcon size={20} color={colors.text3} />
          <TextInput
            value={q}
            onChangeText={(text) => { setPerson(null); setQ(text); }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={() => remember(q)}
            // A label, not a sample value.
            placeholder="Movies, shows, people, genres"
            placeholderTextColor={colors.text3}
            style={styles.input}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {hasQuery ? (
            <Pressable onPress={clear} style={styles.clearX} accessibilityRole="button" accessibilityLabel="Clear search">
              <Text style={styles.clearXText}>×</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {!hasQuery ? (
        <>
          <View style={styles.group}>
            <Label>Recent searches</Label>
            {recent.length ? (
              <View style={styles.wrap}>
                {recent.map((item) => (
                  <Pressable key={item} onPress={() => pick(item)} style={({ pressed }) => [styles.recent, pressed && { backgroundColor: colors.surface1 }]}>
                    <Text style={styles.recentIcon}>↺</Text>
                    <Text style={styles.recentText}>{item}</Text>
                  </Pressable>
                ))}
              </View>
            ) : <Text style={styles.muted}>Your searches show up here.</Text>}
          </View>
          <View style={styles.group}>
            <Label>Browse by genre</Label>
            {genres.length ? (
              <View style={styles.tiles}>
                {genres.map((name, index) => {
                  const tone = toneArt(20 + index * 23, 0.34, 0.07);
                  return (
                    <Pressable key={name} onPress={() => pick(name)} style={({ pressed }) => [{ width: tileWidth }, pressed && { opacity: 0.8 }]}>
                      <View style={styles.tile}>
                        <LinearGradient colors={tone.colors} start={tone.start} end={tone.end} style={StyleSheet.absoluteFill} />
                        <Text style={styles.tileLabel} numberOfLines={1}>{name}</Text>
                        <Text style={styles.tileCount}>{genreCounts.get(name)} TITLES</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : !offline && (shows.isPending || movieFacets.isPending) ? <ActivityIndicator color={colors.accent} style={styles.spinner} /> : (
              <Text style={styles.muted}>{offline ? 'Nothing on this tablet yet.' : 'No genres yet: they come from your library’s metadata.'}</Text>
            )}
          </View>
        </>
      ) : (
        <>
          {person ? (
            <View style={styles.personHead}>
              <Text style={styles.label}>TITLES WITH {person.toUpperCase()}</Text>
              <TextAction label="Back to results" onPress={() => setPerson(null)} style={styles.pushRight} />
            </View>
          ) : null}
          {loading ? <ActivityIndicator color={colors.accent} style={styles.spinner} /> : null}
          {hasQuery && none ? (
            <Text style={styles.none}>No results for “{person || q.trim()}”</Text>
          ) : null}
          {people.length ? (
            <View style={styles.group}>
              <Label>{`People · ${people.length}`}</Label>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.peopleRow}>
                {people.map((item, index) => (
                  <Pressable key={item.id} onPress={() => { remember(q); setPerson(item.title); }} style={styles.personCard}>
                    {({ pressed }) => (
                      <>
                        <Art url={item.imageUrl} width={112} tone={castTone(index)} radius={8} style={[styles.personArt, pressed && { opacity: 0.8 }]} />
                        <Text style={styles.personName}>{item.title}</Text>
                        <Text style={styles.personSub} numberOfLines={2}>{item.meta}</Text>
                      </>
                    )}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}
          {movieCards.length ? (
            <View style={styles.group}>
              <Label>{`Movies · ${movieTotal}`}</Label>
              <View style={styles.grid}>
                {movieCards.map((card) => <PosterCard key={card.key} card={card} width={posterWidth} />)}
              </View>
            </View>
          ) : null}
          {showCards.length ? (
            <View style={styles.group}>
              <Label>{`TV · ${showTotal}`}</Label>
              <View style={styles.grid}>
                {showCards.map((card) => <PosterCard key={card.key} card={card} width={posterWidth} />)}
              </View>
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { gap: 28, paddingTop: 12, paddingHorizontal: PAD, paddingBottom: 36 },
  top: { gap: 16 },
  title: { fontFamily: fonts.display, fontSize: 36, letterSpacing: -0.72, color: colors.text1, height: 44, textAlignVertical: 'center' },
  box: {
    height: 52, borderRadius: 12, backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.line,
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 6,
  },
  input: { flex: 1, minWidth: 0, height: '100%', color: colors.text1, fontSize: 17, fontFamily: fonts.ui, padding: 0 },
  clearX: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  clearXText: { fontSize: 18, color: colors.text2 },
  group: { gap: 12 },
  label: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.88, color: colors.text3 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recent: {
    height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.line,
    flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  recentIcon: { fontSize: 14, color: colors.text3 },
  recentText: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
  muted: { fontFamily: fonts.ui, fontSize: 14, color: colors.text3 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { height: 88, borderRadius: 10, overflow: 'hidden', paddingVertical: 14, paddingHorizontal: 16, justifyContent: 'space-between', borderWidth: 1, borderColor: colors.outline },
  tileLabel: { fontFamily: fonts.display, fontSize: 18, color: colors.text1 },
  tileCount: { fontFamily: fonts.mono, fontSize: 11, color: '#ffffffaa' },
  spinner: { marginVertical: 24 },
  personHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pushRight: { marginLeft: 'auto' },
  none: { paddingVertical: 48, textAlign: 'center', fontFamily: fonts.ui, fontSize: 15, color: colors.text2 },
  bleed: { marginHorizontal: -PAD },
  peopleRow: { gap: 16, paddingHorizontal: PAD },
  personCard: { width: 112 },
  personArt: { width: 112, height: 140 },
  personName: { fontFamily: fonts.uiMedium, fontSize: 13, lineHeight: 17, color: colors.text1, marginTop: 8 },
  personSub: { fontFamily: fonts.ui, fontSize: 12, lineHeight: 16, color: colors.text3, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 24 },
});
