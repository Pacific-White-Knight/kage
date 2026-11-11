import { useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet } from 'react-native';

import { PartRow } from '@/components/audioRows';
import { DetailLoading, DetailPage } from '@/components/DetailPage';
import { Art } from '@/components/ui';
import {
  audioProgressText, audioResumePoint, useAudioCollection, useAudioDownloadButton, useAudioPlay, useAudioRefresh,
} from '@/lib/audio';
import { useLibrary } from '@/lib/data';
import { lengthText, plural } from '@/lib/format';
import { usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';

/** An Audio library collection (audiobook, radio show, comedy album): Continue, the parts in order. */
export default function AudioCollectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const player = usePlayer();
  const api = useApi();
  const { flash } = useUi();
  const { offline, downloads } = useLibrary();
  const { data: detail, error, refetch } = useAudioCollection(id);
  const play = useAudioPlay();
  const refresh = useAudioRefresh();
  const download = useAudioDownloadButton(detail);

  if (!detail) return <DetailLoading error={error ? error.message : null} onRetry={() => void refetch()} />;

  const here = player.source?.nav?.type === 'audio' && player.source.nav.id === detail.id;
  const downloaded = downloads.some((d) => d.key === `audio:${detail.id}` && d.state === 'done');
  const { progress, parts } = detail;
  const resume = audioResumePoint(detail);
  const label = progress.finished ? 'Play again' : progress.started ? `Continue · ${resume.index + 1} of ${parts.length}` : 'Play';

  const playedSet = (run: () => Promise<unknown>) => {
    if (offline) {
      flash('Needs your server');
      return;
    }
    void run().then(refresh).catch(() => flash('Couldn’t reach your server'));
  };

  const more = () => {
    // Android dialogs hold three buttons: Cancel and the two that fit where you are.
    const fromStart = { text: 'Play from the start', onPress: () => void play(detail, { index: 0, position: 0 }) };
    const allPlayed = { text: 'Mark all played', onPress: () => playedSet(() => api.audioPlayedSet(detail.id, true)) };
    const allUnplayed = { text: 'Mark all unplayed', onPress: () => playedSet(() => api.audioPlayedSet(detail.id, false)) };
    const actions = progress.finished ? [allUnplayed] : progress.started ? [fromStart, allPlayed] : [allPlayed];
    Alert.alert(detail.title, `${audioProgressText(detail)}\n\nThe ✓ on each part marks it played or unplayed.`, [{ text: 'Cancel', style: 'cancel' }, ...actions]);
  };

  const kicker = ['AUDIO', detail.year ? String(detail.year) : '', detail.offlineCopy ? 'OFFLINE' : ''].filter(Boolean).join(' · ');

  return (
    <DetailPage
      art={<Art url={detail.coverUrl} size={232} radius={10} title={detail.title} seed={detail.id} caption captionSize={22} fit="contain" style={styles.heroArt} />}
      kicker={kicker}
      title={detail.title}
      sub={detail.author || detail.groupTitle}
      meta={progress.started ? audioProgressText(detail) : [plural(parts.length, 'part'), detail.duration ? lengthText(detail.duration) : ''].filter(Boolean).join(' · ')}
      playState={here ? (player.playWhenReady ? 'pause' : 'resume') : 'play'}
      playLabel={here ? undefined : label}
      onPlay={() => (here ? player.toggle() : void play(detail))}
      download={download}
      onMore={more}
    >
      {parts.map((part, index) => (
        <PartRow
          key={part.id}
          part={part}
          index={index}
          current={here && player.track?.id === part.id}
          downloaded={downloaded}
          onPress={() => {
            if (here && player.track?.id === part.id) {
              player.toggle();
              return;
            }
            // A part you stopped in resumes there; a played one starts over.
            const at = part.playback && !part.playback.watched ? part.playback.positionSeconds : 0;
            void play(detail, { index, position: at });
          }}
          onPlayed={(watched) => playedSet(() => api.audioPartPlayedSet(part.id, watched))}
        />
      ))}
    </DetailPage>
  );
}

const styles = StyleSheet.create({
  heroArt: { elevation: 18, shadowColor: '#000', shadowOpacity: 0.7, shadowRadius: 30, shadowOffset: { width: 0, height: 24 } },
});
