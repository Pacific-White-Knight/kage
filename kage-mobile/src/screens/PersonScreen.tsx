import type { IPersonCredit, IPersonLibraryTitle, IPersonRole } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { DETAIL_STACK_WIDTH, DetailChrome, DetailHero, detailStyles, DetailTitle } from '@/components/detail';
import { IPosterCard, PosterCard, posterGridWidth } from '@/components/PosterCard';
import { LoadState, SectionHeader, TextAction } from '@/components/ui';
import { movieOpen, showOpen, tmdbMovieOpen, tmdbShowOpen } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { useApi } from '@/lib/session';
import { colors, fonts } from '@/theme';

type KindFilter = 'all' | 'movie' | 'show';

/** TMDB's known_for_department as the label above the name. */
const KNOWN_FOR_LABEL: Record<string, string> = {
  Acting: 'Actor',
  Directing: 'Director',
  Writing: 'Writer',
  Production: 'Producer',
  Editing: 'Editor',
  Camera: 'Cinematographer',
  Sound: 'Sound',
  Creator: 'Creator',
};

/** The filmography grid shows this many, then "Show all". */
const FIRST_PAGE = 48;
/** A biography longer than this gets "Read more". */
const BIO_FOLD = 320;

/** 'YYYY-MM-DD' as a UTC date, so the day doesn't shift with the time zone. */
const dateOf = (value: string | null) => {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  if (!y) return null;
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
};
const dateText = (date: Date) => date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const ageAt = (born: Date, at: Date) => {
  let age = at.getUTCFullYear() - born.getUTCFullYear();
  if (at.getUTCMonth() < born.getUTCMonth() || (at.getUTCMonth() === born.getUTCMonth() && at.getUTCDate() < born.getUTCDate())) age -= 1;
  return age;
};

/** "2019 · as Neo", "2021 · Director", "2008 · as Maya · Writer". */
const roleSub = (row: IPersonRole & { year: number | null }) => [
  row.year ? String(row.year) : '',
  row.character ? `as ${row.character}` : '',
  row.jobs.join(', '),
].filter(Boolean).join(' · ');

const libraryCard = (row: IPersonLibraryTitle): IPosterCard => ({
  key: `${row.kind}:${row.id}`,
  title: row.title,
  sub: roleSub(row),
  url: row.posterUrl,
  watched: row.watched,
  progress: row.watched ? 0 : row.progress,
  badge: row.kind === 'show' ? row.unwatchedCount : 0,
  onPress: () => (row.kind === 'movie' ? movieOpen(row.id) : showOpen(row.id)),
});

/** A title we don't have opens its TMDB-filled page. */
const creditCard = (row: IPersonCredit): IPosterCard => ({
  key: `${row.kind}:${row.tmdbId}`,
  title: row.title,
  sub: roleSub(row),
  url: row.posterUrl,
  onPress: !row.tmdbId ? undefined : row.kind === 'movie' ? () => tmdbMovieOpen(row.tmdbId) : () => tmdbShowOpen(row.tmdbId),
});

/**
 * A person (from a cast or guest-star card): photo, name, birth and death, birthplace, biography,
 * TMDB / IMDb links, then what they're in across the library and the rest of their filmography
 * (All / Movies / TV). Needs the server.
 */
export const PersonScreen = () => {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const offline = useOffline();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<KindFilter>('all');
  const [bioOpen, setBioOpen] = useState(false);
  const [all, setAll] = useState(false);
  const { data: person, error, refetch } = useQuery({
    queryKey: ['person-detail', id],
    queryFn: () => api.person(Number(id)),
    enabled: !offline && Number(id) > 0,
  });

  if (!person || String(person.tmdbId) !== id) {
    return (
      <View style={detailStyles.screen}>
        <LoadState
          error={offline ? 'People pages need a connection to your server.'
            : error ? 'Couldn’t load this person. TMDB may be unreachable and nothing in your library credits them.' : null}
          onRetry={() => void refetch()}
          style={styles.load}
        />
        <DetailChrome />
      </View>
    );
  }

  const narrow = width < DETAIL_STACK_WIDTH;
  const born = dateOf(person.birthday);
  const died = dateOf(person.deathday);
  const meta = [
    born ? (died ? `Born ${dateText(born)}` : `Born ${dateText(born)} (age ${ageAt(born, new Date())})`) : '',
    died ? (born ? `Died ${dateText(died)} (aged ${ageAt(born, died)})` : `Died ${dateText(died)}`) : '',
    person.placeOfBirth || '',
  ];
  const label = (person.knownFor && KNOWN_FOR_LABEL[person.knownFor]) || person.knownFor || 'Person';
  const links = person.offline ? [] : [
    ['TMDB', `https://www.themoviedb.org/person/${person.tmdbId}`],
    ...(person.imdbId ? [['IMDb', `https://www.imdb.com/name/${person.imdbId}`]] : []),
  ];

  // Library titles are already in "In your library": the filmography lists only the rest.
  const others = person.filmography.filter((row) => !row.libraryId);
  const counts: Record<KindFilter, number> = {
    all: others.length,
    movie: others.filter((row) => row.kind === 'movie').length,
    show: others.filter((row) => row.kind === 'show').length,
  };
  const filtered = others.filter((row) => filter === 'all' || row.kind === filter);
  const shown = all ? filtered : filtered.slice(0, FIRST_PAGE);
  const cardWidth = posterGridWidth(width, 148, 16);
  const longBio = person.biography.length > BIO_FOLD;

  return (
    <View style={detailStyles.screen}>
      <ScrollView style={detailStyles.screen}>
        <DetailHero title={person.name} backdropUrl={null} posterUrl={person.photoUrl} width={width}>
          <Text style={styles.kind}>{label}</Text>
          <DetailTitle title={person.name} credit="" meta={meta} rating={null} narrow={narrow} />
          {person.alsoKnownAs.length ? (
            <Text style={styles.aka} numberOfLines={2}><Text style={styles.akaLabel}>Also known as </Text>{person.alsoKnownAs.join(', ')}</Text>
          ) : null}
          {person.biography ? (
            <View style={styles.bio}>
              <Text style={styles.bioText} numberOfLines={bioOpen ? undefined : 4}>{person.biography}</Text>
              <View style={styles.bioFoot}>
                {longBio ? <TextAction label={bioOpen ? 'Show less' : 'Read more'} onPress={() => setBioOpen((open) => !open)} /> : null}
                <Text style={styles.source}>From TMDB</Text>
              </View>
            </View>
          ) : null}
          {person.offline ? (
            <Text style={styles.note}>TMDB couldn’t be reached, so this shows only the credits stored with your library.</Text>
          ) : null}
          {links.length ? (
            <View style={styles.links}>
              {links.map(([name, href]) => (
                <Pressable
                  key={name}
                  onPress={() => void Linking.openURL(href)}
                  style={({ pressed }) => [styles.link, pressed && { backgroundColor: colors.surface2 }]}
                  accessibilityRole="link"
                >
                  <Text style={styles.linkText}>{name} ↗</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </DetailHero>

        <View style={styles.body}>
          {person.titles.length ? (
            <View style={styles.section}>
              <SectionHeader title="In your library" count={String(person.titles.length)} style={styles.flush} />
              <View style={styles.grid}>
                {person.titles.map((row) => {
                  const card = libraryCard(row);
                  return <PosterCard key={card.key} card={card} width={cardWidth} titleSize={15} />;
                })}
              </View>
            </View>
          ) : (
            <Text style={styles.none}>Nothing in your library features {person.name}.</Text>
          )}

          {others.length ? (
            <View style={styles.section}>
              <View style={styles.filmHead}>
                <SectionHeader title="Filmography" count={String(others.length)} style={styles.flush} />
                <View style={styles.chips}>
                  {([['all', 'All'], ['movie', 'Movies'], ['show', 'TV']] as [KindFilter, string][]).map(([key, name]) => {
                    const on = filter === key;
                    return (
                      <Pressable
                        key={key}
                        onPress={() => { setFilter(key); setAll(false); }}
                        style={[styles.chip, on && { backgroundColor: colors.text1 }]}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: on }}
                      >
                        <Text style={[styles.chipText, on && { color: colors.bg }]}>{name}</Text>
                        <Text style={[styles.chipCount, on && { color: colors.bg }]}>{counts[key]}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <View style={styles.grid}>
                {shown.map((row) => {
                  const card = creditCard(row);
                  return <PosterCard key={card.key} card={card} width={cardWidth} titleSize={15} />;
                })}
              </View>
              {filtered.length > shown.length ? (
                <Pressable onPress={() => setAll(true)} style={({ pressed }) => [styles.more, pressed && { backgroundColor: colors.surface2 }]} accessibilityRole="button">
                  <Text style={styles.moreText}>Show all {filtered.length}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
      <DetailChrome />
    </View>
  );
};

const styles = StyleSheet.create({
  load: { flex: 1 },
  kind: { fontFamily: fonts.monoMedium, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase', color: colors.text3, marginBottom: -4 },
  aka: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 20, color: colors.text2 },
  akaLabel: { color: colors.text3 },
  bio: { maxWidth: 680, gap: 8, marginTop: 4 },
  bioText: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 24.75, color: colors.body },
  bioFoot: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  source: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3 },
  note: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  links: { flexDirection: 'row', gap: 8 },
  link: { height: 34, paddingHorizontal: 14, borderRadius: 17, borderWidth: 1, borderColor: colors.line, justifyContent: 'center' },
  linkText: { fontFamily: fonts.uiMedium, fontSize: 13, color: colors.text2 },
  body: { paddingHorizontal: 32, paddingBottom: 36 },
  section: { paddingTop: 32, gap: 16 },
  /** The body already has the page's side padding. */
  flush: { paddingHorizontal: 0 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 24 },
  none: { paddingTop: 32, fontFamily: fonts.ui, fontSize: 14, color: colors.text2 },
  filmHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  chips: { flexDirection: 'row', gap: 8 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.surface2, flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
  chipCount: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3 },
  more: {
    alignSelf: 'center', height: 44, paddingHorizontal: 20, borderRadius: 10, borderWidth: 1, borderColor: colors.line,
    justifyContent: 'center', marginTop: 8,
  },
  moreText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
});
