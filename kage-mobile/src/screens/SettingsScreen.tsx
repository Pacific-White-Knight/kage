import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { ProfileSheet, useSignOut } from '@/components/AvatarMenu';
import { BackIcon, ChevronIcon } from '@/components/icons';
import { useToast } from '@/components/Toast';
import { Soon } from '@/components/ui';
import { useConnectivity } from '@/lib/connectivity';
import { gb } from '@/lib/download-ui';
import { StreamMax, useDownloads } from '@/lib/downloads';
import { useSession } from '@/lib/session';
import { tabGo } from '@/lib/tabs';
import { colors, fonts } from '@/theme';

/**
 * Settings (KageMobile.dc.html `isSettings`), device things only: the server's own settings
 * (libraries, tasks, metadata, accounts) stay in the web and desktop apps. Left section nav, right
 * pane; the nav moves above the pane on narrow screens.
 */
type Section = 'playback' | 'downloads' | 'account';

const SECTIONS: [Section, string][] = [['playback', 'Playback'], ['downloads', 'Downloads'], ['account', 'Account']];

/** Streaming ceiling (IDeviceSettings.streamMax): smaller files always play as they are. */
const STREAM_MAX: [StreamMax, string, string][] = [
  ['original', 'Original', 'Every file plays as it is, up to 4K'],
  ['1080', 'Up to 1080p', '4K files are converted to 1080p by the server'],
  ['720', 'Up to 720p', 'For a slow connection; bigger files are converted to 720p'],
];

/** Download quality: only Original exists (the server has no convert-to-file yet). */
const QUALITY: [string, string, boolean][] = [
  ['Original', 'Same file as the server, up to 4K', true],
  ['1080p', 'About 1.6 GB per hour', false],
  ['720p', 'About 0.8 GB per hour', false],
];

const STACK_WIDTH = 720;

/** The design's 51×31 switch. */
const Switch = ({ on }: { on: boolean }) => (
  <View style={[styles.switch, { justifyContent: on ? 'flex-end' : 'flex-start', backgroundColor: on ? colors.accent : colors.line }]}>
    <View style={styles.knob} />
  </View>
);

const ToggleRow = ({ title, sub, on, onPress, divider }: { title: string; sub: string; on: boolean; onPress: () => void; divider?: boolean }) => (
  <Pressable
    onPress={onPress}
    style={[styles.toggleRow, divider && styles.divider]}
    accessibilityRole="switch"
    accessibilityState={{ checked: on }}
  >
    <View style={styles.flex}>
      <Text style={styles.rowTitle}>{title}</Text>
      <Text style={styles.rowSub}>{sub}</Text>
    </View>
    <Switch on={on} />
  </Pressable>
);

export const SettingsScreen = () => {
  const params = useLocalSearchParams<{ sec?: string }>();
  const { width } = useWindowDimensions();
  const { state } = useSession();
  const { offline } = useConnectivity();
  const { settings, setSetting, storage, items } = useDownloads();
  const toast = useToast();
  const signOut = useSignOut();
  const [section, setSection] = useState<Section>(
    params.sec === 'account' || params.sec === 'downloads' ? params.sec : 'playback',
  );
  const [profiles, setProfiles] = useState(false);
  const stacked = width < STACK_WIDTH;
  const user = state.status === 'signedIn' ? state.user : null;
  const serverUrl = state.status === 'signedIn' ? state.serverUrl : '';

  const used = storage?.usedBytes ?? Object.values(items).filter((item) => item.done).reduce((sum, item) => sum + item.size, 0);
  const total = storage?.totalBytes ?? 0;
  const storageLabel = `${gb(used)} GB of ${total ? `${Math.round(total / 1024 ** 3)} GB` : '—'}`;
  const storagePct = `${Math.max(1, total ? (used / total) * 100 : 0).toFixed(1)}%` as `${number}%`;

  const close = () => (router.canGoBack() ? router.back() : router.navigate('/'));

  const nav = (
    <View style={[styles.nav, stacked && styles.navStacked]}>
      {SECTIONS.map(([key, label]) => {
        const on = section === key;
        return (
          <Pressable
            key={key}
            onPress={() => setSection(key)}
            style={[styles.navItem, on && { backgroundColor: colors.surface2 }]}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.navText, { color: on ? colors.text1 : colors.text2 }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  const playback = (
    <>
      <View style={[styles.card, styles.qualityCard]}>
        <Text style={styles.cardTitle}>Streaming quality</Text>
        {STREAM_MAX.map(([id, label, desc], index) => {
          const on = settings.streamMax === id;
          return (
            <Pressable
              key={id}
              onPress={() => setSetting('streamMax', id)}
              style={[styles.option, index > 0 && styles.divider]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
            >
              <View style={[styles.ring, { borderColor: on ? colors.accent : colors.text4 }]}>
                <View style={[styles.ringDot, { backgroundColor: on ? colors.accent : 'transparent' }]} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.rowTitle, { color: on ? colors.text1 : colors.text2 }]}>{label}</Text>
                <Text style={styles.rowSub}>{desc}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.note}>Applies to this tablet only. You can still change the quality of one video in the player.</Text>
    </>
  );

  const downloads = (
    <>
      <View style={[styles.card, styles.qualityCard]}>
        <Text style={styles.cardTitle}>Download quality</Text>
        {QUALITY.map(([label, desc, works], index) => {
          const on = works;
          return (
            <Pressable
              key={label}
              onPress={() => { if (!works) toast(`${label} downloads are coming soon`); }}
              style={[styles.option, index > 0 && styles.divider]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
            >
              <View style={[styles.ring, { borderColor: on ? colors.accent : colors.text4 }]}>
                <View style={[styles.ringDot, { backgroundColor: on ? colors.accent : 'transparent' }]} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.rowTitle, { color: on ? colors.text1 : colors.text2 }]}>{label}</Text>
                <Text style={styles.rowSub}>{desc}</Text>
              </View>
              {works ? null : <Soon />}
            </Pressable>
          );
        })}
      </View>
      <View style={[styles.card, styles.toggleCard]}>
        <ToggleRow
          title="Download over Wi-Fi only"
          sub="Downloads wait until you're on Wi-Fi"
          on={settings.wifiOnly}
          onPress={() => setSetting('wifiOnly', !settings.wifiOnly)}
        />
        <ToggleRow
          title="Remove watched episodes"
          sub="Frees space after you finish an episode"
          on={settings.autoDelete}
          onPress={() => setSetting('autoDelete', !settings.autoDelete)}
          divider
        />
      </View>
      <View style={[styles.card, styles.storageCard]}>
        <View style={styles.storageHead}>
          <Text style={styles.storageTitle}>On this tablet</Text>
          <Text style={styles.storageLabel}>{storageLabel}</Text>
        </View>
        <View style={styles.storageTrack}><View style={[styles.storageFill, { width: storagePct }]} /></View>
      </View>
      <Pressable onPress={() => tabGo('downloads')} style={styles.link} accessibilityRole="button">
        <Text style={styles.linkText}>Open Downloads →</Text>
      </Pressable>
    </>
  );

  const account = (
    <>
      {offline ? (
        <View style={styles.offNote}>
          <Text style={styles.offNoteText}>Profiles live on your server. Connect to switch profile.</Text>
        </View>
      ) : null}
      <View style={[styles.card, styles.kvCard]}>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>Server</Text>
          <Text style={styles.kvValue} numberOfLines={1}>{serverUrl}</Text>
        </View>
        <View style={[styles.kvRow, styles.divider]}>
          <Text style={styles.kvKey}>Signed in as</Text>
          <Text style={styles.kvValue} numberOfLines={1}>{user ? `${user.username} · ${user.role === 'admin' ? 'Admin' : 'Member'}` : ''}</Text>
        </View>
      </View>
      <View style={styles.card}>
        <Pressable
          onPress={() => (offline ? toast('Switching profiles needs a connection to your server') : setProfiles(true))}
          style={({ pressed }) => [styles.actionRow, pressed && { backgroundColor: colors.surface2 }, offline && { opacity: 0.4 }]}
          accessibilityRole="button"
        >
          <Text style={[styles.rowTitle, styles.flex]}>Switch profile</Text>
          <ChevronIcon />
        </Pressable>
        <Pressable
          onPress={signOut}
          style={({ pressed }) => [styles.actionRow, styles.divider, pressed && { backgroundColor: colors.surface2 }]}
          accessibilityRole="button"
        >
          <View style={styles.flex}>
            <Text style={[styles.rowTitle, { color: colors.danger }]}>Sign out</Text>
            <Text style={styles.rowSub}>Downloads stay on this tablet</Text>
          </View>
        </Pressable>
      </View>
    </>
  );

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.head}>
          <Pressable
            onPress={close}
            style={({ pressed }) => [styles.back, pressed && { backgroundColor: colors.surface2 }]}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <BackIcon size={20} />
          </Pressable>
          <Text style={styles.title}>Settings</Text>
        </View>
        <View style={[styles.body, stacked && styles.bodyStacked]}>
          {nav}
          <View style={[styles.pane, stacked && styles.paneStacked]}>
            {section === 'playback' ? playback : section === 'downloads' ? downloads : account}
          </View>
        </View>
      </ScrollView>
      <ProfileSheet visible={profiles} onClose={() => setProfiles(false)} />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingBottom: 36 },
  flex: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingRight: 32, paddingBottom: 16, paddingLeft: 20 },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.display, fontSize: 36, letterSpacing: -0.72, color: colors.text1 },
  body: { flexDirection: 'row', gap: 24, paddingHorizontal: 32, alignItems: 'flex-start' },
  bodyStacked: { flexDirection: 'column', gap: 16 },
  nav: { width: 232, gap: 2 },
  navStacked: { width: 'auto', flexDirection: 'row', gap: 8 },
  navItem: { height: 48, paddingHorizontal: 14, borderRadius: 10, justifyContent: 'center' },
  navText: { fontFamily: fonts.uiMedium, fontSize: 15 },
  pane: { flex: 1, minWidth: 0, gap: 16 },
  paneStacked: { alignSelf: 'stretch' },
  card: { borderRadius: 12, backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.surface2, overflow: 'hidden' },
  qualityCard: { paddingTop: 18, paddingHorizontal: 20, paddingBottom: 8 },
  cardTitle: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.text1, marginBottom: 6 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60 },
  divider: { borderTopWidth: 1, borderTopColor: colors.surface2 },
  ring: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  ringDot: { width: 10, height: 10, borderRadius: 5 },
  rowTitle: { fontFamily: fonts.ui, fontSize: 15, color: colors.text1 },
  rowSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3, marginTop: 2 },
  toggleCard: { paddingVertical: 6, paddingHorizontal: 20 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 64 },
  switch: { width: 51, height: 31, borderRadius: 16, padding: 2, flexDirection: 'row' },
  knob: { width: 27, height: 27, borderRadius: 14, backgroundColor: colors.text1 },
  storageCard: { paddingVertical: 18, paddingHorizontal: 20, gap: 8 },
  storageHead: { flexDirection: 'row', alignItems: 'baseline' },
  storageTitle: { fontFamily: fonts.ui, fontSize: 15, color: colors.text1 },
  storageLabel: { marginLeft: 'auto', fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  storageTrack: { height: 6, borderRadius: 3, backgroundColor: colors.surface3, overflow: 'hidden' },
  storageFill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  note: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3, paddingHorizontal: 4 },
  link: { alignSelf: 'flex-start', paddingVertical: 8 },
  linkText: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.accent },
  offNote: { borderRadius: 12, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, paddingVertical: 14, paddingHorizontal: 16 },
  offNoteText: { fontFamily: fonts.ui, fontSize: 14, color: colors.body },
  kvCard: { paddingHorizontal: 20 },
  kvRow: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 56 },
  kvKey: { flex: 1, fontFamily: fonts.ui, fontSize: 15, color: colors.text1 },
  kvValue: { flexShrink: 1, fontFamily: fonts.mono, fontSize: 13, color: colors.text2 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingHorizontal: 20 },
});
