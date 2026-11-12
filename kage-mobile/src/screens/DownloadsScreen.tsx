import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Art } from '@/components/Art';
import { CloseIcon, PauseGlyph, ResumeGlyph, RetryIcon, SavedMark, TrashIcon } from '@/components/icons';
import { toneArt } from '@/lib/art';
import { movieOpen, showOpen } from '@/lib/cards';
import { useConnectivity } from '@/lib/connectivity';
import { dlGroups, gb, IDlGroup } from '@/lib/download-ui';
import { IDlItem, useDownloads } from '@/lib/downloads';
import { IOfflineIndex, storedMovie, storedShow, useOfflineIndex } from '@/lib/offline-store';
import { playOpen } from '@/lib/play';
import { hueFor } from '@/lib/tone';
import { inProgress } from '@/lib/video';
import { colors, fonts } from '@/theme';

const sizeOf = (items: IDlItem[]) => items.reduce((sum, item) => sum + item.size, 0);

const open = (group: IDlGroup) => (group.titleKind === 'movie' ? movieOpen(group.titleId) : showOpen(group.titleId));

/** Plays the first unwatched downloaded episode, or the movie from its resume point. */
const playGroup = (group: IDlGroup, done: IDlItem[], data: IOfflineIndex) => {
  if (group.titleKind === 'movie') {
    const movie = storedMovie(data, group.titleId);
    const item = done[0];
    const resume = movie && !movie.watched && inProgress(movie.playback) ? movie.playback?.positionSeconds || 0 : 0;
    playOpen({ fileId: item.id, itemKind: 'movie', itemId: group.titleId, start: resume });
    return;
  }
  const show = storedShow(data, group.titleId);
  const episodes = new Map((show?.seasons || []).flatMap((season) => season.episodes).map((episode) => [episode.id, episode]));
  const pick = done.find((item) => !episodes.get(item.file.itemId)?.playback.watched) || done[0];
  const episode = episodes.get(pick.file.itemId);
  const start = episode && inProgress(episode.playback) ? episode.playback.positionSeconds : 0;
  playOpen({ fileId: pick.id, itemKind: 'episode', itemId: pick.file.itemId, start });
};

const Poster = ({ group, onPress }: { group: IDlGroup; onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={group.title}>
    <Art url={group.posterUrl} width={48} tone={toneArt(hueFor(group.title), 0.36, 0.07)} radius={6} style={styles.poster} />
  </Pressable>
);

const RoundBtn = ({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [styles.round, pressed && { backgroundColor: colors.surface2 }]}
    accessibilityRole="button"
    accessibilityLabel={label}
  >
    {children}
  </Pressable>
);

/**
 * The Downloads tab (KageMobile.dc.html `isDownloads`): Pause all / Resume all, what's in progress
 * (grouped by movie, or by show and season) and what's on this tablet, then the storage line.
 */
export const DownloadsScreen = () => {
  const { items, activeId, storage, pause, resume, retry, remove, pauseAll, resumeAll } = useDownloads();
  const { offline } = useConnectivity();
  const data = useOfflineIndex();
  const groups = dlGroups(items, data);

  const pendingGroups = groups.filter((group) => group.items.some((item) => !item.done));
  const doneGroups = groups.filter((group) => group.items.some((item) => item.done));
  const pendingAll = Object.values(items).filter((item) => !item.done);
  const canPauseAll = Boolean(activeId);
  const canResumeAll = !activeId && pendingAll.some((item) => item.state === 'paused');

  const used = storage?.usedBytes ?? sizeOf(Object.values(items).filter((item) => item.done));
  const total = storage?.totalBytes ?? 0;
  const storageLabel = `${gb(used)} GB of ${total ? `${Math.round(total / 1024 ** 3)} GB` : '—'}`;
  const storagePct = `${Math.max(1, total ? (used / total) * 100 : 0).toFixed(1)}%` as `${number}%`;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.head}>
        <Text style={styles.title}>Downloads</Text>
        {canPauseAll ? (
          <Pressable onPress={pauseAll} style={styles.headAction} accessibilityRole="button">
            <Text style={styles.headActionText}>Pause all</Text>
          </Pressable>
        ) : null}
        {canResumeAll ? (
          <Pressable onPress={resumeAll} style={styles.headAction} accessibilityRole="button">
            <Text style={styles.headActionText}>Resume all</Text>
          </Pressable>
        ) : null}
      </View>

      {pendingGroups.length ? (
        <View>
          <Text style={styles.label}>IN PROGRESS · {pendingGroups.length}</Text>
          {pendingGroups.map((group) => {
            const tv = group.titleKind === 'show';
            const pend = group.items.filter((item) => !item.done);
            const ids = pend.map((item) => item.id);
            const fail = pend.some((item) => item.state === 'failed');
            const paused = pend.every((item) => item.state === 'paused');
            const size = sizeOf(group.items);
            const got = group.items.reduce((sum, item) => sum + item.bytes, 0);
            const pct = Math.round(size ? (got / size) * 100 : 0);
            const nDone = group.items.length - pend.length;
            const cur = pend.find((item) => item.id === activeId);
            const prog = tv ? `${nDone} of ${group.items.length} episodes` : `${gb(got)} of ${gb(size)} GB`;
            const waitingWifi = pend.some((item) => item.state === 'waitingWifi');
            const waitingNet = pend.some((item) => item.state === 'waitingNetwork' || item.state === 'waitingSignIn');
            const status = fail ? `Failed · Connection lost · ${pct}%`
              : offline ? `Waiting for connection · ${prog}`
                : paused ? `Paused · ${prog}`
                  : cur ? `Downloading${tv ? ` E${cur.file.episodeNumber}` : ''} · ${prog} · ${pct}%`
                    : waitingWifi ? `Waiting for Wi-Fi · ${prog}`
                      : waitingNet ? `Waiting for connection · ${prog}`
                        : `Queued · ${prog}`;
            const statusColor = fail ? colors.danger : cur ? colors.body : colors.text3;
            const barColor = fail ? colors.danger : paused || !cur ? colors.text4 : colors.accent;
            return (
              <View key={group.key} style={styles.row}>
                <Poster group={group} onPress={() => open(group)} />
                <View style={styles.middle}>
                  <Pressable onPress={() => open(group)} accessibilityRole="button">
                    <Text style={styles.rowTitle} numberOfLines={1}>{group.title}</Text>
                  </Pressable>
                  <Text style={[styles.status, { color: statusColor }]} numberOfLines={1}>{status}</Text>
                  <View style={styles.track}><View style={[styles.fill, { width: `${pct}%`, backgroundColor: barColor }]} /></View>
                </View>
                {!fail && !paused ? <RoundBtn label="Pause" onPress={() => pause(ids)}><PauseGlyph size={18} /></RoundBtn> : null}
                {!fail && paused ? (
                  <RoundBtn label="Resume" onPress={() => resume(ids)}>
                    <View style={{ marginLeft: 2 }}><ResumeGlyph size={18} /></View>
                  </RoundBtn>
                ) : null}
                {fail && !offline ? (
                  <Pressable onPress={() => retry(ids)} style={styles.retry} accessibilityRole="button">
                    <RetryIcon size={14} />
                    <Text style={styles.retryText}>Retry</Text>
                  </Pressable>
                ) : null}
                <RoundBtn label="Cancel" onPress={() => remove(ids, group.title)}><CloseIcon size={16} /></RoundBtn>
              </View>
            );
          })}
        </View>
      ) : null}

      {doneGroups.length ? (
        <View>
          <Text style={styles.label}>ON THIS TABLET · {doneGroups.length}</Text>
          {doneGroups.map((group) => {
            const done = group.items.filter((item) => item.done);
            const n = done.length;
            const sub = `${group.titleKind === 'show' ? `${n} ${n === 1 ? 'episode' : 'episodes'} · ` : ''}${gb(sizeOf(done))} GB · Original`;
            return (
              <View key={group.key} style={styles.row}>
                <Poster group={group} onPress={() => open(group)} />
                <Pressable onPress={() => open(group)} style={[styles.middle, { gap: 5 }]} accessibilityRole="button">
                  <Text style={styles.rowTitle} numberOfLines={1}>{group.title}</Text>
                  <View style={styles.subRow}>
                    <SavedMark size={13} />
                    <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
                  </View>
                </Pressable>
                <RoundBtn label="Play" onPress={() => playGroup(group, done, data)}>
                  <View style={{ marginLeft: 2 }}><ResumeGlyph size={18} /></View>
                </RoundBtn>
                <RoundBtn label="Remove download" onPress={() => remove(done.map((item) => item.id), group.title)}>
                  <TrashIcon size={18} />
                </RoundBtn>
              </View>
            );
          })}
        </View>
      ) : null}

      {!pendingGroups.length && !doneGroups.length ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No downloads yet</Text>
          <Text style={styles.emptyText}>Tap the download button on a movie, season or episode to watch it without a connection.</Text>
        </View>
      ) : null}

      <View style={styles.storage}>
        <View style={styles.storageHead}>
          <Text style={styles.storageTitle}>On this tablet</Text>
          <Text style={styles.storageLabel}>{storageLabel}</Text>
        </View>
        <View style={styles.storageTrack}><View style={[styles.storageFill, { width: storagePct }]} /></View>
        <Pressable
          onPress={() => router.push({ pathname: '/settings', params: { sec: 'downloads' } })}
          style={styles.settingsLink}
          accessibilityRole="button"
        >
          <Text style={styles.settingsLinkText}>Download settings</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { gap: 20, paddingTop: 12, paddingHorizontal: 32, paddingBottom: 36 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 48 },
  title: { flex: 1, fontFamily: fonts.display, fontSize: 36, letterSpacing: -0.72, color: colors.text1 },
  headAction: { paddingVertical: 12, paddingHorizontal: 8 },
  headActionText: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.accent },
  label: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.88, color: colors.text3, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.surface2 },
  poster: { width: 48, height: 72 },
  middle: { flex: 1, minWidth: 0, gap: 6 },
  rowTitle: { fontFamily: fonts.uiMedium, fontSize: 16, color: colors.text1 },
  status: { fontFamily: fonts.ui, fontSize: 13 },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.surface3, overflow: 'hidden', maxWidth: 560 },
  fill: { height: '100%', borderRadius: 2 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  retry: {
    height: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.accent,
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  retryText: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.accent },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sub: { flexShrink: 1, fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  empty: {
    paddingVertical: 56, paddingHorizontal: 24, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, borderRadius: 12,
    alignItems: 'center', gap: 8,
  },
  emptyTitle: { fontFamily: fonts.displayMedium, fontSize: 20, color: colors.text1, textAlign: 'center' },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text3, textAlign: 'center' },
  storage: { gap: 8, maxWidth: 560 },
  storageHead: { flexDirection: 'row', alignItems: 'baseline' },
  storageTitle: { fontFamily: fonts.ui, fontSize: 15, color: colors.text1 },
  storageLabel: { marginLeft: 'auto', fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  storageTrack: { height: 6, borderRadius: 3, backgroundColor: colors.surface3, overflow: 'hidden' },
  storageFill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  settingsLink: { paddingVertical: 8, alignSelf: 'flex-start' },
  settingsLinkText: { fontFamily: fonts.ui, fontSize: 14, color: colors.accent },
});
