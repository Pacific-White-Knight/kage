import type { IMovieCard } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { AdminMenu } from '@/components/AdminMenu';
import {
  ActionButton, CastRow, CollectionRow, DETAIL_STACK_WIDTH, DetailChrome, DetailHero, detailStyles, DetailTitle, GenreChips, ScoreRow, SimilarRow, Synopsis,
} from '@/components/detail';
import { DownloadButton } from '@/components/DownloadButton';
import { CheckGlyph, MoreIcon, PlayGlyph, TrailerGlyph } from '@/components/icons';
import { ListSheet } from '@/components/ListSheet';
import { useToast } from '@/components/Toast';
import { LoadState, ProgressLine } from '@/components/ui';
import { movieCard } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { useDownloads } from '@/lib/downloads';
import { downloadedTitles, movieLocalFile, similarAmong } from '@/lib/offline-library';
import { offlineRefreshDetail, storedMovie, useOfflineIndex } from '@/lib/offline-store';
import { watchedSave } from '@/lib/pending-sync';
import { playOpen } from '@/lib/play';
import { useApi, useSession } from '@/lib/session';
import { trailerOpen } from '@/lib/trailer';
import { filesByQuality, hoursMinutes, inProgress, leftText, playVersionFromFile, ratioOf } from '@/lib/video';
import { colors } from '@/theme';

type Sheet = null | 'versions' | 'menu';

/**
 * A movie: header, Play / Resume with versions, watched, trailer, download, cast, its collection and
 * more like this. Offline it shows the copy saved with the download, no collection row, and only
 * downloaded titles in "More like this".
 */
export const MovieDetailScreen = () => {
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
    queryKey: ['movie', id],
    queryFn: () => api.movie(id).then((row) => {
      offlineRefreshDetail('movie', row);
      return row;
    }),
  });
  const similar = useQuery({ queryKey: ['movie', id, 'similar'], queryFn: () => api.movieSimilar(id), enabled: !offline });
  const collection = useQuery({ queryKey: ['movie', id, 'collection'], queryFn: () => api.movieCollection(id), enabled: !offline });
  const movie = offline ? storedMovie(index, id) ?? fetched : fetched;
  const [fileId, setFileId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const admin = state.status === 'signedIn' && state.user.role === 'admin';

  if (!movie) {
    return (
      <View style={detailStyles.screen}>
        <LoadState
          error={offline ? 'This movie isn’t on this tablet.' : error ? 'Couldn’t load this movie.' : null}
          onRetry={() => void refetch()}
          style={styles.load}
        />
        <DetailChrome />
      </View>
    );
  }

  const watched = Boolean(movie.watched || movie.playback?.watched);
  const resumable = !watched && inProgress(movie.playback);
  const versions = filesByQuality(movie.files).map(playVersionFromFile);
  // The picked version, else the one on this tablet, else the best.
  const localId = movieLocalFile(movie, items);
  const version = versions.find((row) => row.fileId === (fileId ?? localId)) || versions[0] || null;
  const multi = versions.length > 1;
  const narrow = width < DETAIL_STACK_WIDTH;

  const play = (fromStart: boolean) => {
    if (!version) {
      toast('There’s no file for this movie on the server');
      return;
    }
    if (offline && !items[version.fileId]?.done) {
      toast('Not on this tablet · needs a connection to your server');
      return;
    }
    playOpen({ fileId: version.fileId, itemKind: 'movie', itemId: movie.id, start: fromStart || !resumable ? 0 : movie.playback?.positionSeconds || 0 });
  };

  const toggleWatched = () => {
    const next = !watched;
    if (offline) {
      void watchedSave(api, true, 'movie', movie.id, next);
      toast(next ? 'Marked as watched' : 'Marked as unwatched');
      return;
    }
    queryClient.setQueryData<IMovieCard>(['movie', id], (current) => current && ({
      ...current,
      watched: next,
      playback: current.playback ? { ...current.playback, watched: next } : current.playback,
    }));
    toast(next ? 'Marked as watched' : 'Marked as unwatched');
    api.watchedSet('movie', movie.id, next).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: ['home'] });
        void queryClient.invalidateQueries({ queryKey: ['movies'] });
        void queryClient.invalidateQueries({ queryKey: ['movie', id] });
      },
      (err: unknown) => {
        void queryClient.invalidateQueries({ queryKey: ['movie', id] });
        toast(err instanceof Error ? err.message : 'Couldn’t update it');
      },
    );
  };

  // null while "More like this" loads (the row shows placeholders).
  const similarRows = offline ? similarAmong(movie, downloadedTitles(index, items).movies) : similar.data ?? (similar.isPending ? null : []);
  const similarCards = similarRows ? similarRows.slice(0, 12).map(movieCard) : null;

  const belowPoster = resumable ? (
    <View style={detailStyles.progressBox}>
      <ProgressLine ratio={ratioOf(movie.playback)} />
      <Text style={detailStyles.progressLabel}>{leftText(movie.playback)}</Text>
    </View>
  ) : watched ? (
    <View style={detailStyles.watchedBox}>
      <CheckGlyph size={14} />
      <Text style={detailStyles.watchedText}>Watched</Text>
    </View>
  ) : null;

  return (
    <View style={detailStyles.screen}>
      <ScrollView style={detailStyles.screen}>
        <DetailHero title={movie.title} backdropUrl={movie.backdropUrl} posterUrl={movie.posterUrl} width={width} belowPoster={belowPoster}>
          <DetailTitle
            title={movie.title}
            credit={movie.directors?.length ? `Directed by ${movie.directors.join(', ')}` : ''}
            meta={[
              movie.year ? String(movie.year) : '',
              movie.runtime ? hoursMinutes(movie.runtime) : '',
              [movie.quality, movie.hdr].filter(Boolean).join(' '),
            ]}
            rating={movie.rating}
            narrow={narrow}
          />
          <ScoreRow scores={movie.scores} score={movie.score} />
          <GenreChips genres={movie.genres || []} />
          <View style={detailStyles.buttons}>
            <View style={styles.playGroup}>
              <Pressable
                onPress={() => play(false)}
                style={({ pressed }) => [detailStyles.play, multi && detailStyles.playSplit, pressed && { backgroundColor: colors.accentHover }]}
                accessibilityRole="button"
              >
                <PlayGlyph size={14} color={colors.onAccent} />
                <Text style={detailStyles.playText}>{resumable ? 'Resume' : 'Play'}</Text>
              </Pressable>
              {multi && version ? (
                <Pressable
                  onPress={() => setSheet('versions')}
                  style={({ pressed }) => [detailStyles.version, pressed && { backgroundColor: colors.accentHover }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Version: ${version.name}`}
                >
                  <Text style={detailStyles.versionText}>{version.short}</Text>
                  <Text style={detailStyles.versionCaret}>▾</Text>
                </Pressable>
              ) : null}
            </View>
            {resumable ? <ActionButton label="Play from start" onPress={() => play(true)} /> : null}
            {movie.trailerKey ? (
              <ActionButton
                label="Trailer"
                square
                onPress={() => (offline ? toast('Trailers need a connection') : trailerOpen(movie.trailerKey, movie.title))}
              >
                <TrailerGlyph />
              </ActionButton>
            ) : null}
            <ActionButton label={watched ? 'Mark as unwatched' : 'Mark as watched'} square onPress={toggleWatched}>
              <CheckGlyph size={18} color={watched ? colors.green : colors.text1} width={2.4} />
            </ActionButton>
            <DownloadButton
              variant="hero"
              request={version ? { kind: 'movie', detail: movie, fileIds: [version.fileId], label: movie.title } : null}
            />
            {admin ? (
              <ActionButton label="More" square onPress={() => setSheet('menu')}>
                <MoreIcon size={18} />
              </ActionButton>
            ) : null}
          </View>
          <Synopsis text={movie.overview} />
        </DetailHero>
        <CastRow cast={movie.cast || []} />
        {offline ? null : (
          <CollectionRow collection={collection.isPending ? undefined : collection.data ?? null} name={movie.collection?.name} />
        )}
        <SimilarRow cards={similarCards} />
        {similarCards && !similarCards.length ? <View style={styles.bottom} /> : null}
      </ScrollView>
      <DetailChrome />

      <ListSheet
        visible={sheet === 'versions'}
        title="Play version"
        rows={versions.map((row) => ({
          key: row.fileId,
          label: row.name,
          sub: row.detail,
          right: row.size,
          radio: true,
          on: row.fileId === version?.fileId,
          onPress: () => { setFileId(row.fileId); setSheet(null); },
        }))}
        onClose={() => setSheet(null)}
      />
      {admin ? (
        <AdminMenu
          kind="movie"
          id={movie.id}
          title={movie.title}
          sub={movie.year ? String(movie.year) : ''}
          visible={sheet === 'menu'}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  load: { flex: 1 },
  playGroup: { flexDirection: 'row' },
  bottom: { height: 36 },
});
