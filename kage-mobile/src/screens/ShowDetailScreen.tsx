import type { IEpisode, ISeriesCard } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { AdminMenu } from '@/components/AdminMenu';
import {
  ActionButton, CastRow, DETAIL_STACK_WIDTH, DetailChrome, DetailHero, detailStyles, DetailTitle, GenreChips, ScoreRow, SimilarRow, Synopsis,
} from '@/components/detail';
import { DownloadButton } from '@/components/DownloadButton';
import { EpisodeRow } from '@/components/EpisodeRow';
import { CheckGlyph, PlayGlyph } from '@/components/icons';
import { useToast } from '@/components/Toast';
import { LoadState, ProgressLine } from '@/components/ui';
import { showCard } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { IEnqueue, useDownloads } from '@/lib/downloads';
import { downloadedTitles, similarAmong } from '@/lib/offline-library';
import { offlineRefreshDetail, storedShow, useOfflineIndex } from '@/lib/offline-store';
import { watchedSave } from '@/lib/pending-sync';
import { playOpen } from '@/lib/play';
import { useApi, useSession } from '@/lib/session';
import { hueFor } from '@/lib/tone';
import { IEpisodeRef, inProgress, nextUp, seasonLabel, seasonsOrdered, seasonsText, showYears } from '@/lib/video';
import { colors, fonts } from '@/theme';

/** Runs `task` over `items`, a few at a time. */
const inBatches = async <T,>(items: T[], task: (item: T) => Promise<unknown>, size = 6) => {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(task));
};

const episodePlay = (episode: IEpisode, fromStart = false) => {
  const file = episode.files[0];
  if (!file) return false;
  playOpen({
    fileId: file.id,
    itemKind: 'episode',
    itemId: episode.id,
    start: !fromStart && inProgress(episode.playback) ? episode.playback.positionSeconds : 0,
  });
  return true;
};

const NOT_HERE = 'Not on this tablet · needs a connection to your server';

/**
 * A show: header, Play next episode, seasons and episodes, downloads (show, season, episode), cast
 * and more like this. Offline it shows the copy saved with the downloads; episodes that aren't on
 * this tablet are dimmed.
 */
export const ShowDetailScreen = () => {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const { state } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const offline = useOffline();
  const index = useOfflineIndex();
  const { items } = useDownloads();
  const { data: fetched, error, refetch } = useQuery({
    queryKey: ['show', id],
    queryFn: () => api.show(id).then((row) => {
      offlineRefreshDetail('show', row);
      return row;
    }),
  });
  const similarOnline = useQuery({ queryKey: ['show', id, 'similar'], queryFn: () => api.seriesSimilar(id), enabled: !offline });
  const show = offline ? storedShow(index, id) ?? fetched : fetched;
  const [picked, setPicked] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const admin = state.status === 'signedIn' && state.user.role === 'admin';

  if (!show) {
    return (
      <View style={detailStyles.screen}>
        <LoadState
          error={offline ? 'This show isn’t on this tablet.' : error ? 'Couldn’t load this show.' : null}
          onRetry={() => void refetch()}
          style={styles.load}
        />
        <DetailChrome />
      </View>
    );
  }

  const narrow = width < DETAIL_STACK_WIDTH;
  const hue = hueFor(show.title);
  const seasons = seasonsOrdered(show.seasons);
  const regularSeasons = seasons.filter((season) => season.seasonNumber > 0).length;
  const episodes = seasons.flatMap((season) => season.episodes);
  const seen = episodes.filter((episode) => episode.playback.watched).length;
  const total = episodes.length;
  const done = total > 0 && seen === total;
  const here = (episode: IEpisode) => Boolean(episode.files[0] && items[episode.files[0].id]?.done);
  const upNext = nextUp(seasons);
  // Offline: the next episode if it's here, else the first unwatched one that is, else any that is.
  let next: IEpisodeRef | null = upNext;
  if (offline && !(upNext && here(upNext.episode))) {
    const local = seasons.filter((row) => row.seasonNumber > 0)
      .flatMap((row) => row.episodes.map((episode) => ({ season: row, episode })))
      .filter(({ episode }) => here(episode));
    next = local.find(({ episode }) => !episode.playback.watched) || local[0] || null;
  }
  const seasonNumber = picked ?? next?.season.seasonNumber ?? seasons[0]?.seasonNumber ?? null;
  const season = seasons.find((row) => row.seasonNumber === seasonNumber) || null;
  const seasonEpisodes = season?.episodes || [];
  const seasonDone = seasonEpisodes.length > 0 && seasonEpisodes.every((episode) => episode.playback.watched);

  /** Marks episodes on the page at once, then on the server. */
  const watchedSet = (targets: IEpisode[], watched: boolean, message?: string) => {
    if (offline) {
      for (const episode of targets) void watchedSave(api, true, 'episode', episode.id, watched);
      if (message) toast(message);
      return;
    }
    const ids = new Set(targets.map((episode) => episode.id));
    queryClient.setQueryData<ISeriesCard>(['show', id], (current) => current && ({
      ...current,
      seasons: (current.seasons || []).map((row) => ({
        ...row,
        episodes: row.episodes.map((episode) => (ids.has(episode.id) ? { ...episode, playback: { ...episode.playback, watched } } : episode)),
      })),
    }));
    if (message) toast(message);
    inBatches(targets, (episode) => api.watchedSet('episode', episode.id, watched)).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: ['show', id] });
        void queryClient.invalidateQueries({ queryKey: ['shows'] });
        void queryClient.invalidateQueries({ queryKey: ['home'] });
      },
      (err: unknown) => {
        void queryClient.invalidateQueries({ queryKey: ['show', id] });
        toast(err instanceof Error ? err.message : 'Couldn’t update it');
      },
    );
  };

  const play = () => {
    if (offline && !next) toast('No episodes on this tablet');
    else if (!next || !episodePlay(next.episode)) toast('None of this show’s episodes has a file on the server');
  };
  const episodeTap = (episode: IEpisode) => {
    if (offline && episode.files[0] && !here(episode)) toast(NOT_HERE);
    else if (!episodePlay(episode)) toast('This episode isn’t in your library');
  };

  /** Each episode's first file, as one download. */
  const request = (targets: IEpisode[], label: string): IEnqueue => ({
    kind: 'show', detail: show, label, fileIds: targets.flatMap((episode) => (episode.files[0] ? [episode.files[0].id] : [])),
  });
  // null while "More like this" loads (the row shows placeholders).
  const similar = offline ? similarAmong(show, downloadedTitles(index, items).shows) : similarOnline.data ?? (similarOnline.isPending ? null : []);

  const belowPoster = !done && seen > 0 ? (
    <View style={detailStyles.progressBox}>
      <ProgressLine ratio={seen / total} />
      <Text style={detailStyles.progressLabel}>{seen} of {total} episodes watched</Text>
    </View>
  ) : done ? (
    <View style={detailStyles.watchedBox}>
      <CheckGlyph size={14} />
      <Text style={detailStyles.watchedText}>Watched</Text>
    </View>
  ) : null;

  const playLabel = next
    ? `${inProgress(next.episode.playback) ? 'Resume' : 'Play'} S${next.season.seasonNumber} · E${next.episode.episodeNumber}`
    : offline ? 'Nothing downloaded' : 'Play';

  return (
    <View style={detailStyles.screen}>
      <ScrollView style={detailStyles.screen}>
        <DetailHero title={show.title} backdropUrl={show.backdropUrl} posterUrl={show.posterUrl} width={width} belowPoster={belowPoster}>
          <DetailTitle
            title={show.title}
            credit={show.creators?.length ? `Created by ${show.creators.join(', ')}` : ''}
            meta={[showYears(show), regularSeasons ? seasonsText(regularSeasons) : '', total ? `${total} episodes` : '']}
            rating={show.rating}
            narrow={narrow}
          />
          <ScoreRow scores={show.scores} score={show.score} />
          <GenreChips genres={show.genres || []} />
          <View style={detailStyles.buttons}>
            <Pressable
              onPress={play}
              style={({ pressed }) => [detailStyles.play, pressed && { backgroundColor: colors.accentHover }]}
              accessibilityRole="button"
            >
              <PlayGlyph size={14} color={colors.onAccent} />
              <Text style={detailStyles.playText}>{playLabel}</Text>
            </Pressable>
            {show.trailerKey ? (
              <ActionButton
                label="Trailer"
                onPress={() => (offline ? toast('Trailers need a connection') : void Linking.openURL(`https://www.youtube.com/watch?v=${show.trailerKey}`))}
              />
            ) : null}
            <ActionButton
              label={done ? 'Mark show as unwatched' : 'Mark show as watched'}
              square
              onPress={() => watchedSet(episodes, !done, done ? 'Marked show as unwatched' : `Marked all ${total} episodes as watched`)}
            >
              <CheckGlyph size={18} color={done ? colors.green : colors.text1} width={2.4} />
            </ActionButton>
            <DownloadButton
              variant="hero"
              request={request(episodes, show.title)}
              parts={seasons.map((row) => ({ label: seasonLabel(row.seasonNumber), fileIds: request(row.episodes, '').fileIds }))}
            />
          </View>
          <Synopsis text={show.overview} />
        </DetailHero>

        <View style={styles.episodes}>
          <View style={styles.epHead}>
            <Text style={styles.epTitle}>Episodes</Text>
            <Text style={styles.epCount}>{seasonEpisodes.length} episodes</Text>
            <View style={styles.epActions}>
              <DownloadButton
                variant="season"
                request={season ? request(seasonEpisodes, `${show.title} · ${seasonLabel(season.seasonNumber)}`) : null}
              />
              <View style={styles.epDivider} />
              <Pressable
                onPress={() => season && watchedSet(
                  seasonEpisodes,
                  !seasonDone,
                  `Marked ${seasonLabel(season.seasonNumber)} as ${seasonDone ? 'unwatched' : 'watched'}`,
                )}
                style={styles.epAction}
                accessibilityRole="button"
              >
                <Text style={styles.epActionText}>{seasonDone ? 'Mark season unwatched' : 'Mark season watched'}</Text>
              </Pressable>
            </View>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.seasons}>
            {seasons.map((row) => {
              const on = row.seasonNumber === seasonNumber;
              return (
                <Pressable
                  key={row.id}
                  onPress={() => setPicked(row.seasonNumber)}
                  style={[styles.seasonChip, on && { backgroundColor: colors.text1 }]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.seasonText, on && { color: colors.bg }]}>{seasonLabel(row.seasonNumber)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.list}>
            {seasonEpisodes.map((episode) => (
              <EpisodeRow
                key={episode.id}
                episode={episode}
                hue={hue}
                isNext={next?.episode.id === episode.id}
                stillWidth={narrow ? 128 : 208}
                dim={offline && !here(episode)}
                download={request([episode], `${show.title} S${season?.seasonNumber ?? 0} · E${episode.episodeNumber}`)}
                onPlay={() => episodeTap(episode)}
                onToggle={() => watchedSet([episode], !episode.playback.watched)}
              />
            ))}
          </View>
        </View>

        <CastRow cast={show.cast || []} />
        <SimilarRow cards={similar ? similar.map(showCard) : null} />
        {similar && !similar.length ? <View style={styles.bottom} /> : null}
      </ScrollView>
      <DetailChrome onMore={admin ? () => setMenu(true) : undefined} />
      {admin ? (
        <AdminMenu
          kind="series"
          id={show.id}
          title={show.title}
          sub={showYears(show)}
          visible={menu}
          onClose={() => setMenu(false)}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  load: { flex: 1 },
  bottom: { height: 36 },
  episodes: { paddingTop: 12, paddingHorizontal: 32, gap: 14 },
  epHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 },
  epTitle: { fontFamily: fonts.displayMedium, fontSize: 22, color: colors.text1 },
  epCount: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3 },
  epActions: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 12 },
  epAction: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  epActionText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.accent },
  epDivider: { width: 1, height: 18, backgroundColor: colors.line },
  bleed: { marginHorizontal: -32 },
  seasons: { gap: 8, paddingHorizontal: 32 },
  seasonChip: { height: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: colors.surface2, justifyContent: 'center' },
  seasonText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
  list: { gap: 4 },
});
