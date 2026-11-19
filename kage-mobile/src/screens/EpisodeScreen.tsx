import type { IEpisodeDetail, IEpisodeStripItem } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Art } from '@/components/Art';
import {
  ActionButton, CastRow, DETAIL_STACK_WIDTH, DetailChrome, DetailHero, detailStyles, DetailTitle, ScoreRow, Synopsis,
} from '@/components/detail';
import { DownloadButton } from '@/components/DownloadButton';
import { CheckGlyph, PlayGlyph } from '@/components/icons';
import { useToast } from '@/components/Toast';
import { ArtProgress, LoadState, ProgressLine, SectionHeader } from '@/components/ui';
import { toneArt } from '@/lib/art';
import { episodeOpen, showOpen } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { offlineRefreshDetail } from '@/lib/offline-store';
import { playOpen } from '@/lib/play';
import { useApi } from '@/lib/session';
import { hueFor } from '@/lib/tone';
import { fileBadges, inProgress, leftText, minutesText, ratioOf, seasonLabel } from '@/lib/video';
import { colors, fonts } from '@/theme';

const STRIP_WIDTH = 240;
const STRIP_GAP = 16;

/** 'YYYY-MM-DD' → "Feb 7, 2025" (UTC, so the day doesn't shift with the time zone). */
const airText = (value: string | null) => {
  if (!value) return '';
  const [y, m, d] = value.split('-').map(Number);
  if (!y) return '';
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

/** One episode in "More from Season N": the card opens its page, the ▶ plays it. */
const StripCard = ({ row, current, hue }: { row: IEpisodeStripItem; current: boolean; hue: number }) => {
  const { watched } = row.playback;
  const play = () => {
    if (!row.fileId) return;
    playOpen({ fileId: row.fileId, itemKind: 'episode', itemId: row.id, start: inProgress(row.playback) ? row.playback.positionSeconds : 0 });
  };
  return (
    <Pressable
      onPress={current ? undefined : () => episodeOpen(row.id)}
      style={({ pressed }) => [styles.strip, pressed && !current && { opacity: 0.85 }]}
      accessibilityRole="button"
      accessibilityLabel={[`Episode ${row.episodeNumber}, ${row.title}`, current ? 'viewing' : '', watched ? 'watched' : ''].filter(Boolean).join(', ')}
    >
      <View>
        <Art
          url={row.stillUrl}
          width={STRIP_WIDTH}
          tone={toneArt(hue + row.episodeNumber * 9, 0.3, 0.05)}
          radius={8}
          style={styles.stripArt}
        >
          {row.fileId ? (
            <View style={styles.center}>
              <Pressable onPress={play} hitSlop={12} style={({ pressed }) => [styles.play, pressed && styles.playOn]} accessibilityRole="button" accessibilityLabel={`Play episode ${row.episodeNumber}`}>
                <PlayGlyph size={13} />
              </Pressable>
            </View>
          ) : null}
          {current ? <View style={styles.viewing}><Text style={styles.viewingText}>Viewing</Text></View> : null}
          {watched ? <View style={styles.check}><CheckGlyph size={12} color={colors.green} width={2.6} /></View> : null}
          {inProgress(row.playback) ? <ArtProgress ratio={ratioOf(row.playback)} /> : null}
        </Art>
        {current ? <View pointerEvents="none" style={styles.ring} /> : null}
      </View>
      <Text style={styles.stripMeta}>{[`E${row.episodeNumber}`, row.runtime ? minutesText(row.runtime) : ''].filter(Boolean).join(' · ')}</Text>
      <Text style={[styles.stripTitle, current && { color: colors.accent }]} numberOfLines={1}>{row.title}</Text>
    </Pressable>
  );
};

/**
 * An episode (from a show's episode list): its still (▶ plays), Play / Resume, watched and download,
 * air date, runtime, quality, synopsis, director and writers, guest stars, and the rest of its
 * season. Needs the server: offline, a show's episode rows play straight away instead.
 */
export const EpisodeScreen = () => {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const offline = useOffline();
  const { width } = useWindowDimensions();
  const stripRef = useRef<ScrollViewInstance>(null);
  const { data: episode, error, refetch } = useQuery({ queryKey: ['episode', id], queryFn: () => api.episode(id), enabled: !offline });
  useFocusEffect(useCallback(() => { if (!offline) void refetch(); }, [refetch, offline]));
  // The show (usually cached from its page): the backdrop, and the detail a download is saved with.
  const seriesId = episode?.seriesId ?? '';
  const { data: show } = useQuery({
    queryKey: ['show', seriesId],
    queryFn: () => api.show(seriesId).then((row) => {
      offlineRefreshDetail('show', row);
      return row;
    }),
    enabled: Boolean(seriesId) && !offline,
  });

  if (!episode || episode.id !== id) {
    return (
      <View style={detailStyles.screen}>
        <LoadState
          error={offline ? 'Episode pages need a connection to your server.' : error ? 'Couldn’t load this episode.' : null}
          onRetry={() => void refetch()}
          style={styles.load}
        />
        <DetailChrome />
      </View>
    );
  }

  const stacked = width < DETAIL_STACK_WIDTH;
  const hue = hueFor(episode.seriesTitle);
  const file = episode.files[0];
  const { watched } = episode.playback;
  const resumable = inProgress(episode.playback);
  const seasonName = episode.seasonTitle || seasonLabel(episode.seasonNumber);
  const artWidth = stacked ? Math.min(width - 64, 520) : 400;

  const play = (fromStart = false) => {
    if (!file) {
      toast('This episode isn’t in your library');
      return;
    }
    playOpen({ fileId: file.id, itemKind: 'episode', itemId: episode.id, start: !fromStart && resumable ? episode.playback.positionSeconds : 0 });
  };

  /** Marks it on the page at once, then on the server. */
  const toggleWatched = () => {
    const next = !watched;
    queryClient.setQueryData<IEpisodeDetail>(['episode', id], (current) => current && ({
      ...current,
      playback: { ...current.playback, watched: next },
      seasonEpisodes: current.seasonEpisodes.map((row) => (row.id === current.id ? { ...row, playback: { ...row.playback, watched: next } } : row)),
    }));
    api.watchedSet('episode', episode.id, next).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: ['episode', id] });
        void queryClient.invalidateQueries({ queryKey: ['show', episode.seriesId] });
        void queryClient.invalidateQueries({ queryKey: ['shows'] });
        void queryClient.invalidateQueries({ queryKey: ['home'] });
      },
      (err: unknown) => {
        void queryClient.invalidateQueries({ queryKey: ['episode', id] });
        toast(err instanceof Error ? err.message : 'Couldn’t update it');
      },
    );
  };

  const art = (
    <Pressable onPress={() => play()} disabled={!file} accessibilityRole="button" accessibilityLabel={resumable ? 'Resume' : 'Play'}>
      {({ pressed }) => (
        <Art
          url={episode.stillUrl}
          width={artWidth}
          tone={toneArt(hue + episode.episodeNumber * 9, 0.3, 0.05)}
          radius={10}
          style={[styles.still, { width: artWidth }]}
        >
          {file ? (
            <View style={styles.center}>
              <View style={[styles.playBig, pressed && styles.playOn]}><PlayGlyph size={18} color={pressed ? colors.onAccent : undefined} /></View>
            </View>
          ) : null}
        </Art>
      )}
    </Pressable>
  );

  const belowArt = resumable ? (
    <View style={detailStyles.progressBox}>
      <ProgressLine ratio={ratioOf(episode.playback)} />
      <Text style={detailStyles.progressLabel}>{leftText(episode.playback)}</Text>
    </View>
  ) : watched ? (
    <View style={[detailStyles.watchedBox, styles.watchedLeft]}>
      <CheckGlyph size={14} />
      <Text style={detailStyles.watchedText}>Watched</Text>
    </View>
  ) : null;

  const credits = [
    episode.directors.length ? ['Directed by', episode.directors.join(', ')] : null,
    episode.writers.length ? ['Written by', episode.writers.join(', ')] : null,
  ].filter((row): row is string[] => Boolean(row));

  const strip = episode.seasonEpisodes;
  const currentIndex = strip.findIndex((row) => row.id === episode.id);

  return (
    <View style={detailStyles.screen}>
      <ScrollView style={detailStyles.screen}>
        <DetailHero
          title={episode.seriesTitle}
          backdropUrl={show?.backdropUrl}
          posterUrl={null}
          width={width}
          art={art}
          artWidth={artWidth}
          belowPoster={belowArt}
        >
          <View style={styles.crumbs}>
            <Pressable onPress={() => showOpen(episode.seriesId)} hitSlop={8} accessibilityRole="link">
              <Text style={styles.crumb}>{episode.seriesTitle}</Text>
            </Pressable>
            <Text style={styles.crumbSep}>›</Text>
            <Pressable onPress={() => showOpen(episode.seriesId, episode.seasonNumber)} hitSlop={8} accessibilityRole="link">
              <Text style={styles.crumb}>{seasonName}</Text>
            </Pressable>
          </View>
          <Text style={styles.kicker}>S{episode.seasonNumber} · E{episode.episodeNumber}</Text>
          <DetailTitle
            title={episode.title}
            credit=""
            meta={[airText(episode.airDate), episode.runtime ? minutesText(episode.runtime) : '']}
            rating={episode.rating}
            chips={fileBadges(file)}
            narrow={stacked}
          />
          <ScoreRow score={episode.score} />
          <View style={detailStyles.buttons}>
            <Pressable
              onPress={() => play()}
              style={({ pressed }) => [detailStyles.play, pressed && { backgroundColor: colors.accentHover }, !file && { opacity: 0.4 }]}
              accessibilityRole="button"
            >
              <PlayGlyph size={14} color={colors.onAccent} />
              <Text style={detailStyles.playText}>{resumable ? 'Resume' : 'Play'}</Text>
            </Pressable>
            {resumable ? <ActionButton label="Play from start" onPress={() => play(true)} /> : null}
            <ActionButton label={watched ? 'Mark as unwatched' : 'Mark as watched'} square onPress={toggleWatched}>
              <CheckGlyph size={18} color={watched ? colors.green : colors.text1} width={2.4} />
            </ActionButton>
            {file ? (
              <DownloadButton
                variant="hero"
                request={show ? {
                  kind: 'show', detail: show, fileIds: [file.id], label: `${show.title} S${episode.seasonNumber} · E${episode.episodeNumber}`,
                } : null}
              />
            ) : null}
          </View>
          <Synopsis text={episode.overview} lines={10} />
          {credits.length ? (
            <View style={styles.credits}>
              {credits.map(([label, names]) => (
                <Text key={label} style={styles.creditText}><Text style={styles.creditLabel}>{label} </Text>{names}</Text>
              ))}
            </View>
          ) : null}
        </DetailHero>

        <CastRow cast={episode.guestStars} title="Guest stars" />

        {strip.length > 1 ? (
          <View style={styles.section}>
            <SectionHeader title={`More from ${seasonName}`} count={String(strip.length)} />
            <ScrollView
              ref={stripRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.stripRow}
              // Opens on this episode, not the season's first.
              onContentSizeChange={() => {
                if (currentIndex > 0) stripRef.current?.scrollTo({ x: currentIndex * (STRIP_WIDTH + STRIP_GAP), animated: false });
              }}
            >
              {strip.map((row) => <StripCard key={row.id} row={row} current={row.id === episode.id} hue={hue} />)}
            </ScrollView>
          </View>
        ) : null}
        <View style={styles.bottom} />
      </ScrollView>
      <DetailChrome />
    </View>
  );
};

const styles = StyleSheet.create({
  load: { flex: 1 },
  bottom: { height: 36 },
  still: {
    aspectRatio: 16 / 9,
    elevation: 18, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 30, shadowOffset: { width: 0, height: 24 },
  },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  playBig: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#0B0B0Daa', alignItems: 'center', justifyContent: 'center', paddingLeft: 3 },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#0B0B0Daa', alignItems: 'center', justifyContent: 'center', paddingLeft: 2 },
  playOn: { backgroundColor: colors.accent },
  watchedLeft: { justifyContent: 'flex-start' },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  crumb: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text2 },
  crumbSep: { fontFamily: fonts.ui, fontSize: 14, color: colors.text4 },
  kicker: { fontFamily: fonts.monoMedium, fontSize: 12, letterSpacing: 1, color: colors.accent, marginBottom: -4 },
  credits: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 28, rowGap: 6 },
  creditText: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
  creditLabel: { color: colors.text3 },
  section: { paddingTop: 32, gap: 14 },
  stripRow: { paddingHorizontal: 32, paddingVertical: 2, gap: STRIP_GAP },
  strip: { width: STRIP_WIDTH, gap: 4 },
  stripArt: { width: STRIP_WIDTH, aspectRatio: 16 / 9, marginBottom: 6 },
  ring: {
    position: 'absolute', top: -2, left: -2, width: STRIP_WIDTH + 4, height: STRIP_WIDTH * (9 / 16) + 4,
    borderRadius: 10, borderWidth: 2, borderColor: colors.accent,
  },
  viewing: {
    position: 'absolute', top: 8, left: 8, height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: colors.accent,
    justifyContent: 'center',
  },
  viewingText: { fontFamily: fonts.uiSemi, fontSize: 11, color: colors.onAccent },
  check: {
    position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: '#0B0B0Dcc',
    alignItems: 'center', justifyContent: 'center',
  },
  stripMeta: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3 },
  stripTitle: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
});
