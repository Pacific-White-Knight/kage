import { IEpisode, ISeason } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailHeader, DetailLoading, PlayButton } from '@/components/DetailHeader';
import { Poster } from '@/components/Poster';
import { clockText, progressRatio, resumeSeconds } from '@/lib/format';
import { playOpen } from '@/lib/play';
import { useApi } from '@/lib/session';
import { colors, fonts } from '@/theme';

const episodePlay = (episode: IEpisode, start?: number) => {
  const file = episode.files[0];
  if (file) playOpen({ fileId: file.id, itemKind: 'episode', itemId: episode.id, start: start ?? resumeSeconds(episode.playback) });
};

/** The episode Play continues from: one in progress, else the first unwatched, else the first. */
const nextUp = (seasons: ISeason[]) => {
  const all = seasons
    .filter((season) => season.seasonNumber > 0)
    .flatMap((season) => season.episodes.map((episode) => ({ season, episode })))
    .filter(({ episode }) => episode.files.length);
  return all.find(({ episode }) => progressRatio(episode.playback) > 0)
    || all.find(({ episode }) => !episode.playback.watched)
    || all[0]
    || null;
};

/** A show: next up, season picker, episodes. */
export default function ShowScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const { data: show, error, refetch } = useQuery({ queryKey: ['show', id], queryFn: () => api.show(id) });
  const [picked, setPicked] = useState<number | null>(null);
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (!show) return <DetailLoading error={error ? 'Couldn’t load this show.' : null} onRetry={() => void refetch()} />;

  const seasons = show.seasons || [];
  const next = nextUp(seasons);
  const seasonNumber = picked ?? next?.season.seasonNumber ?? seasons[0]?.seasonNumber ?? null;
  const season = seasons.find((s) => s.seasonNumber === seasonNumber) || null;
  const meta = [show.year, show.seasonCount ? `${show.seasonCount} season${show.seasonCount === 1 ? '' : 's'}` : '', show.rating]
    .filter(Boolean).join(' · ');

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <DetailHeader backdropUrl={show.backdropUrl || show.posterUrl} title={show.title} meta={meta}>
        {next ? (
          <View style={{ marginTop: 12 }}>
            <PlayButton
              label={`${resumeSeconds(next.episode.playback) ? 'Resume' : 'Play'} S${next.season.seasonNumber} · E${next.episode.episodeNumber}`}
              onPress={() => episodePlay(next.episode)}
            />
          </View>
        ) : null}
        {show.overview ? <Text style={styles.overview} numberOfLines={4}>{show.overview}</Text> : null}
      </DetailHeader>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {seasons.map((s) => {
          const active = s.seasonNumber === seasonNumber;
          return (
            <Pressable key={s.id} onPress={() => setPicked(s.seasonNumber)} style={[styles.chip, active && styles.chipActive]}>
              <Text style={[styles.chipText, active && { color: colors.onAccent }]}>
                {s.seasonNumber === 0 ? 'Specials' : `Season ${s.seasonNumber}`}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.episodes}>
        {(season?.episodes || []).map((episode) => {
          const resume = resumeSeconds(episode.playback);
          return (
            <View key={episode.id} style={[styles.episode, !episode.files.length && { opacity: 0.4 }]}>
              <Poster
                shape="wide"
                width={150}
                url={episode.stillUrl}
                title=""
                progress={progressRatio(episode.playback)}
                onPress={() => episodePlay(episode)}
              />
              <Pressable style={styles.episodeText} onPress={() => episodePlay(episode)}>
                <Text style={[styles.episodeTitle, episode.playback.watched && { color: colors.text3 }]} numberOfLines={2}>
                  {episode.episodeNumber}. {episode.title}
                </Text>
                <Text style={styles.episodeMeta}>
                  {!episode.files.length ? 'Not in your library'
                    : episode.playback.watched ? 'Watched'
                      : resume ? `${clockText(resume)} watched` : ''}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  overview: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: colors.text2, marginTop: 10 },
  chips: { paddingHorizontal: 20, gap: 8, marginTop: 24 },
  chip: {
    height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.surface2, justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
  episodes: { paddingHorizontal: 20, gap: 14, marginTop: 16 },
  episode: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  episodeText: { flex: 1, gap: 4, paddingTop: 2 },
  episodeTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  episodeMeta: { fontFamily: fonts.ui, fontSize: 12, color: colors.text3 },
});
