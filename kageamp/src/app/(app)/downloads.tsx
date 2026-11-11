import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Art, ToneBox } from '@/components/ui';
import { useLibrary } from '@/lib/data';
import { downloadPercent } from '@/lib/downloads';
import { bytesText, plural } from '@/lib/format';
import { useNav } from '@/lib/nav';
import { hueFor } from '@/lib/tone';
import { useUi } from '@/lib/ui';
import { AudioEngine, IDownload } from '@modules/audio-engine';
import { CHROME_BOTTOM, colors, fonts } from '@/theme';

const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

const quiet = (p: Promise<unknown>) => { void p.catch(() => {}); };

/** The design's status line for an in-progress download. */
const statusText = (d: IDownload) => {
  const pct = downloadPercent(d);
  switch (d.state) {
    case 'downloading': return `Downloading · ${d.doneCount} of ${d.trackCount} tracks · ${pct}%`;
    case 'paused': return `Paused · ${pct}%`;
    case 'failed': return `Failed · ${d.error || 'Download error'} · ${pct}%`;
    case 'waitingWifi': return 'Waiting for Wi-Fi';
    case 'waitingNetwork': return 'Waiting for connection';
    default: return `Queued · ${plural(d.trackCount, 'track')}${d.bytesTotal ? ` · ${mb(d.bytesTotal)} MB` : ''}`;
  }
};

const Cover = ({ d, size }: { d: IDownload; size: number }) => (d.kind === 'album' || d.kind === 'audio'
  ? <Art url={d.coverUrl} size={size} radius={6} title={d.title} seed={d.refId} fit={d.kind === 'audio' ? 'contain' : 'cover'} />
  : (
    <ToneBox
      hue={d.refId === 'liked' ? 80 : hueFor(d.refId)}
      l={d.refId === 'liked' ? 0.62 : 0.36}
      c={d.refId === 'liked' ? 0.12 : 0.08}
      style={{ width: size, height: size, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
    >
      {d.refId === 'liked' ? <Icon name="heart" size={20} color={colors.onAccent} filled /> : null}
    </ToneBox>
  ));

export default function DownloadsScreen() {
  const nav = useNav();
  const { openSheet, flash } = useUi();
  const { downloads, storage } = useLibrary();

  const pending = downloads.filter((d) => d.state !== 'done');
  const done = downloads.filter((d) => d.state === 'done');
  const running = pending.filter((d) => d.state === 'downloading' || d.state === 'queued' || d.state === 'waitingWifi' || d.state === 'waitingNetwork');
  const canResumeAll = !running.length && pending.some((d) => d.state === 'paused' || d.state === 'failed');
  const waitingWifi = pending.some((d) => d.state === 'waitingWifi');
  const open = (d: IDownload) => (d.kind === 'album' ? nav.openAlbum(d.refId) : d.kind === 'audio' ? nav.openAudio(d.refId) : nav.openPlaylist(d.refId));
  const used = storage?.usedBytes ?? 0;
  const total = storage ? storage.usedBytes + storage.freeBytes : 0;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: CHROME_BOTTOM + 16 }}>
        <View style={styles.header}>
          <Text style={styles.h1}>Downloads</Text>
          {running.length ? (
            <Pressable onPress={() => quiet(AudioEngine.dlPauseAll())} hitSlop={6}><Text style={styles.headerAction}>Pause all</Text></Pressable>
          ) : null}
          {canResumeAll ? (
            <Pressable onPress={() => quiet(AudioEngine.dlResumeAll())} hitSlop={6}><Text style={styles.headerAction}>Resume all</Text></Pressable>
          ) : null}
        </View>

        {waitingWifi ? (
          <View style={styles.wifiBanner}>
            <Icon name="wifi" size={22} color={colors.accent} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.bannerTitle}>Waiting for Wi-Fi</Text>
              <Text style={styles.bannerText}>You’re on mobile data and downloads are set to Wi-Fi only.</Text>
            </View>
            <Pressable onPress={() => { quiet(AudioEngine.dlAllowCellular()); flash('Downloading on mobile data'); }} hitSlop={6}>
              <Text style={styles.headerAction}>Download now</Text>
            </Pressable>
          </View>
        ) : null}

        {pending.length ? (
          <View style={{ paddingHorizontal: 8 }}>
            <Text style={styles.group}>IN PROGRESS · {pending.length}</Text>
            {pending.map((d) => {
              const failed = d.state === 'failed';
              const active = d.state === 'downloading';
              const pct = downloadPercent(d);
              return (
                <View key={d.key} style={styles.row}>
                  <Pressable onPress={() => open(d)}><Cover d={d} size={52} /></Pressable>
                  <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                    <Pressable onPress={() => open(d)}><Text style={styles.title} numberOfLines={1}>{d.title}</Text></Pressable>
                    <Text style={[styles.status, { color: failed ? colors.danger : active ? colors.text1 : colors.text3 }]} numberOfLines={1}>{statusText(d)}</Text>
                    <View style={styles.bar}>
                      <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: failed ? colors.danger : active ? colors.accent : colors.muted }]} />
                    </View>
                  </View>
                  {d.state === 'paused' ? (
                    <Pressable onPress={() => quiet(AudioEngine.dlResume(d.key))} style={styles.iconBtn} accessibilityLabel="Resume"><Icon name="play" size={18} /></Pressable>
                  ) : failed ? (
                    <Pressable onPress={() => quiet(AudioEngine.dlRetry(d.key))} style={styles.retry} accessibilityLabel="Retry">
                      <Icon name="retry" size={14} color={colors.accent} />
                      <Text style={styles.retryText}>Retry</Text>
                    </Pressable>
                  ) : (
                    <Pressable onPress={() => quiet(AudioEngine.dlPause(d.key))} style={styles.iconBtn} accessibilityLabel="Pause"><Icon name="pause" size={18} color={colors.text2} /></Pressable>
                  )}
                  <Pressable
                    onPress={() => { quiet(AudioEngine.dlRemove(d.key)); flash('Download cancelled'); }}
                    style={styles.iconBtn}
                    accessibilityLabel="Cancel download"
                  >
                    <Icon name="close" size={16} color={colors.text3} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {done.length ? (
          <View style={{ paddingHorizontal: 8 }}>
            <Text style={[styles.group, { paddingTop: 16 }]}>ON THIS DEVICE · {done.length}</Text>
            {done.map((d) => (
              <View key={d.key} style={[styles.row, { paddingVertical: 8 }]}>
                <Pressable onPress={() => open(d)}><Cover d={d} size={52} /></Pressable>
                <Pressable onPress={() => open(d)} style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Text style={styles.title} numberOfLines={1}>{d.title}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Icon name="downloaded" size={12} />
                    <Text style={styles.sub}>
                      {d.kind === 'album' ? 'Album' : d.kind === 'audio' ? 'Audio' : 'Playlist'} · {plural(d.trackCount, d.kind === 'audio' ? 'part' : 'track')} · {mb(d.bytesDone)} MB
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => { quiet(AudioEngine.dlRemove(d.key)); flash('Removed download'); }}
                  style={styles.iconBtn}
                  accessibilityLabel="Remove download"
                >
                  <Icon name="trash" size={18} color={colors.text3} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        {!downloads.length ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No downloads yet</Text>
            <Text style={styles.emptyText}>Tap the download button on an album or playlist to keep it on this phone.</Text>
          </View>
        ) : null}

        <View style={styles.storage}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={styles.storageLabel}>On this device</Text>
            <Text style={styles.storageValue}>{bytesText(used)}{total ? ` of ${bytesText(total)}` : ''}</Text>
          </View>
          <View style={styles.track}><View style={[styles.fill, { width: `${total ? Math.max(1, (used / total) * 100) : 1}%` }]} /></View>
          <Pressable onPress={() => openSheet({ kind: 'settings' })} hitSlop={6} style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
            <Text style={styles.link}>Download settings</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 20, paddingRight: 8, height: 48, marginTop: 6 },
  h1: { flex: 1, fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.64, color: colors.text1 },
  headerAction: { fontFamily: fonts.uiSemi, fontSize: 14, color: colors.accent, paddingVertical: 12, paddingHorizontal: 8 },
  wifiBanner: {
    marginHorizontal: 20,
    marginBottom: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  bannerTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  bannerText: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: colors.text2 },
  group: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1, color: colors.text3, paddingHorizontal: 12, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 12 },
  title: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  status: { fontFamily: fonts.ui, fontSize: 12 },
  sub: { fontFamily: fonts.ui, fontSize: 12, color: colors.text3 },
  bar: { height: 4, borderRadius: 2, backgroundColor: colors.surface3, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 2 },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  retry: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  retryText: { fontFamily: fonts.uiSemi, fontSize: 13, color: colors.accent },
  emptyBox: {
    marginTop: 24,
    marginHorizontal: 20,
    paddingVertical: 48,
    paddingHorizontal: 24,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    borderRadius: 12,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontFamily: fonts.displayMedium, fontSize: 19, color: colors.text1 },
  emptyText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text3, textAlign: 'center' },
  storage: { gap: 8, paddingHorizontal: 20, paddingTop: 20 },
  storageLabel: { fontFamily: fonts.ui, fontSize: 14, color: colors.text1 },
  storageValue: { marginLeft: 'auto', fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.surface3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  link: { fontFamily: fonts.ui, fontSize: 13, color: colors.accent },
});
