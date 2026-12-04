import type { ILiveTvChannel, ILiveTvChannels, ILiveTvProgram, LiveTvStreamKind } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { NavigationBar } from 'expo-navigation-bar';
import { useFocusEffect } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { memo, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Animated, AppState, BackHandler, Easing, FlatList, LayoutRectangle, Pressable, ScrollView, StyleSheet,
  Text, useWindowDimensions, View,
} from 'react-native';
import type { ListViewToken } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import { AvatarMenu } from '@/components/AvatarMenu';
import { ListSheet } from '@/components/ListSheet';
import { useImageSource } from '@/components/Art';
import { Portal } from '@/components/Portal';
import { useToast } from '@/components/Toast';
import { EmptyBox, LoadState } from '@/components/ui';
import { chromeHide } from '@/lib/chrome';
import { useOffline } from '@/lib/connectivity';
import {
  channelInitials, clockText, episodeLabel, guideLine, minutesLeftText, programsFrom, programTitle, progressOf, relativeText, sourceShort,
} from '@/lib/live';
import { useLivePrograms } from '@/lib/live-programs';
import { useApi } from '@/lib/session';
import { BackIcon, PauseIcon, PlayIcon } from '@/player/icons';
import type { IVideoSurfaceHandle, IVideoTrack, VideoStatus } from '@/player/types';
import { VideoSurface } from '@/player/VideoSurface';
import { colors, fonts } from '@/theme';

/** How a channel is played: its own kind, or `remux` (the server's ffmpeg copy as HLS). */
type LiveMode = LiveTvStreamKind | 'remux';

/** The channel last watched on this tablet. */
const CHANNEL_KEY = 'kage.liveChannel.v1';
const PAD = 32;
const HERO_GAP = 28;
const ROW_H = 84;
/** Playing this far behind the stream's live edge (seconds) counts as behind: "Go live" shows. */
const BEHIND_S = 20;
/** Full screen: the controls hide after this long untouched. */
const CONTROLS_HIDE_MS = 4000;
const GENRES_MAX = 10;

const BAR = { key: 'bar' } as const;
type ListItem = typeof BAR | ILiveTvChannel;

interface ISheetTarget {
  channelId: string;
  start: number;
}

// ---- small parts ----

/** The design's 22 px line icons. */
const ChevronUp = ({ color = colors.body }: { color?: string }) => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><Path d="M6 15l6-6 6 6" /></Svg>
);
const ChevronDown = ({ color = colors.body }: { color?: string }) => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><Path d="M6 9l6 6 6-6" /></Svg>
);
const CcIcon = ({ color }: { color: string }) => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
    <Rect x={3} y={5} width={18} height={14} rx={2} />
    <Path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" />
  </Svg>
);
const ExpandIcon = () => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={colors.text1} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </Svg>
);

const IconButton = ({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: '#ffffff14' }]}
  >
    {children}
  </Pressable>
);

/** The white round play / pause button (44 px in the box, 52 px full screen). */
const PlayButton = ({ paused, size, onPress }: { paused: boolean; size: number; onPress: () => void }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={paused ? 'Play' : 'Pause'}
    style={[styles.playBtn, { width: size, height: size, borderRadius: size / 2 }]}
  >
    {paused ? <View style={{ marginLeft: 2 }}><PlayIcon /></View> : <PauseIcon />}
  </Pressable>
);

/** LIVE (gold) at the live edge; grey while paused or behind it. */
const LiveBadge = ({ paused, atLive }: { paused: boolean; atLive: boolean }) => (
  <View style={[styles.badge, { backgroundColor: atLive ? colors.accent : '#ffffff26' }]}>
    <View style={[styles.badgeDot, { backgroundColor: atLive ? colors.onAccent : colors.body }]} />
    <Text style={[styles.badgeText, { color: atLive ? colors.onAccent : colors.body }]}>{paused ? 'PAUSED' : 'LIVE'}</Text>
  </View>
);

/** A channel's logo on its tile: light for a dark logo, else dark; initials when there's none. */
const ChannelLogo = ({ channel, width, height, radius }: { channel: ILiveTvChannel; width: number; height: number; radius: number }) => {
  const source = useImageSource(channel.logo, width * 2);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const show = source && failedLogo !== channel.logo;
  return (
    <View style={[styles.logoTile, { width, height, borderRadius: radius, backgroundColor: show && channel.logoDark ? colors.body : colors.surface2 }]}>
      {show ? (
        <Image source={source} style={styles.logoImage} contentFit="contain" onError={() => setFailedLogo(channel.logo)} recyclingKey={channel.id} />
      ) : (
        <Text style={[styles.logoText, { fontSize: height > 36 ? 13 : 11 }]} numberOfLines={1}>{channelInitials(channel.name)}</Text>
      )}
    </View>
  );
};

/**
 * The player box's rounded corners: the picture is a SurfaceView underneath the page, which no view
 * can clip, so the corners are painted over in the page colour.
 */
const CornerMask = ({ width, height, radius }: { width: number; height: number; radius: number }) => {
  const r = radius;
  const d = `M0 0H${width}V${height}H0Z M${r} 0H${width - r}A${r} ${r} 0 0 1 ${width} ${r}V${height - r}A${r} ${r} 0 0 1 ${width - r} ${height}H${r}A${r} ${r} 0 0 1 0 ${height - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Path d={d} fill={colors.bg} fillRule="evenodd" />
    </Svg>
  );
};

const Chip = ({ label, on, onPress, star, menu }: { label: string; on: boolean; onPress: () => void; star?: boolean; menu?: boolean }) => (
  <Pressable
    onPress={onPress}
    style={[styles.chip, on ? { backgroundColor: colors.text1, borderColor: colors.text1 } : { backgroundColor: colors.surface1, borderColor: colors.line }]}
    accessibilityRole="button"
    accessibilityState={{ selected: on }}
  >
    {star ? <Text style={[styles.chipText, { color: on ? '#9A7220' : colors.accent }]}>★</Text> : null}
    <Text style={[styles.chipText, { color: on ? colors.bg : colors.body }]}>{label}</Text>
    {menu ? (
      <Svg width={12} height={12} viewBox="0 0 24 24">
        <Path d="M6 9l6 6 6-6" fill="none" stroke={on ? colors.bg : colors.text2} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    ) : null}
  </Pressable>
);

// ---- a guide row ----

interface IRowProps {
  channel: ILiveTvChannel;
  programs: ILiveTvProgram[] | undefined;
  loaded: boolean;
  now: number;
  selected: boolean;
  slots: number;
  sourceName: string;
  columns: number[];
  onTune: (id: string) => void;
  onProgram: (target: ISheetTarget) => void;
}

const ChannelRow = memo(({ channel, programs, loaded, now, selected, slots, sourceName, columns, onTune, onProgram }: IRowProps) => {
  const list = programsFrom(channel, programs, now);
  return (
    <View style={[styles.row, selected && { backgroundColor: '#E8BC5A0a' }]}>
      {selected ? <View style={styles.rowBar} /> : null}
      <Pressable onPress={() => onTune(channel.id)} style={[styles.rowChannel, { width: columns[0] }]} accessibilityRole="button" accessibilityLabel={`Watch ${channel.name}`}>
        <ChannelLogo channel={channel} width={48} height={34} radius={5} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.rowName, { color: selected ? colors.accent : colors.text1 }]} numberOfLines={1}>{channel.name}</Text>
          <View style={styles.rowSourceLine}>
            <Text style={styles.rowSource} numberOfLines={1}>{sourceName}</Text>
            {channel.favorite ? <Text style={[styles.rowSource, { color: colors.accent }]}>★</Text> : null}
          </View>
        </View>
      </Pressable>
      {Array.from({ length: slots }, (_, index) => {
        const program = list[index];
        const flex = { flex: columns[index + 1] };
        if (!program) {
          return (
            <View key={index} style={[styles.slot, flex, { backgroundColor: 'transparent' }]}>
              {index === 0 && loaded ? <Text style={styles.slotEmpty} numberOfLines={1}>No guide info</Text> : null}
            </View>
          );
        }
        const onNow = program.start <= now;
        const episode = guideLine(program);
        return (
          <Pressable
            key={program.start}
            onPress={() => (onNow ? onTune(channel.id) : onProgram({ channelId: channel.id, start: program.start }))}
            style={[styles.slot, flex, { backgroundColor: onNow ? (selected ? '#E8BC5A24' : colors.surface2) : colors.surface1 }]}
          >
            <View style={styles.slotHead}>
              <Text style={[styles.slotTitle, program.muted && styles.slotMuted]} numberOfLines={1}>{programTitle(program)}</Text>
              <Text style={styles.slotTime}>{onNow ? minutesLeftText(program.stop, now) : clockText(program.start)}</Text>
            </View>
            {episode ? <Text style={styles.slotEpisode} numberOfLines={1}>{episode}</Text> : null}
            {onNow ? <View style={[styles.slotProgress, { width: `${progressOf(program, now) * 100}%`, backgroundColor: selected ? colors.accent : colors.text3 }]} /> : null}
            {onNow && selected ? <View style={styles.slotRing} pointerEvents="none" /> : null}
          </Pressable>
        );
      })}
    </View>
  );
});
ChannelRow.displayName = 'ChannelRow';

// ---- program info sheet ----

const ProgramSheet = ({ channel, program, onNow, now, onWatch, onClose }: {
  channel: ILiveTvChannel | null;
  program: ILiveTvProgram | null;
  onNow: ILiveTvProgram | undefined;
  now: number;
  onWatch: () => void;
  onClose: () => void;
}) => {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [anim] = useState(() => new Animated.Value(0));
  const visible = Boolean(channel && program);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    if (!visible) return undefined;
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 250, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: true }).start();
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => sub.remove();
  }, [visible, anim]);

  if (!channel || !program) return null;
  const sheetWidth = Math.min(600, width);
  const episode = episodeLabel(program);
  return (
    <Portal>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim }]}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: '#000000a6' }]} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View
        style={[styles.sheet, {
          width: sheetWidth,
          left: (width - sheetWidth) / 2,
          paddingBottom: 28 + insets.bottom,
          opacity: anim,
          transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
        }]}
      >
        <View style={styles.sheetHandleRow}><View style={styles.sheetHandle} /></View>
        <Text style={styles.sheetChannel}>{channel.name}</Text>
        <Text style={styles.sheetTitle}>{programTitle(program)}</Text>
        {episode ? <Text style={styles.sheetEpisode}>{episode}</Text> : null}
        <View style={styles.sheetTimes}>
          <Text style={styles.sheetTime}>{clockText(program.start)} – {clockText(program.stop)}</Text>
          <Text style={[styles.sheetTime, { color: colors.text4 }]}>·</Text>
          <Text style={styles.sheetTime}>{relativeText(program, now)}</Text>
        </View>
        {program.desc ? <Text style={styles.sheetDesc}>{program.desc}</Text> : null}
        <View style={styles.sheetButtons}>
          <Pressable onPress={onWatch} style={({ pressed }) => [styles.sheetWatch, pressed && { backgroundColor: colors.accentHover }]} accessibilityRole="button">
            <Text style={styles.sheetWatchText}>▶ Watch channel</Text>
          </Pressable>
          <Pressable onPress={onClose} style={({ pressed }) => [styles.sheetClose, pressed && { backgroundColor: colors.line }]} accessibilityRole="button">
            <Text style={styles.sheetCloseText}>Close</Text>
          </Pressable>
        </View>
        {onNow ? <Text style={styles.sheetOnNow}>On now: {programTitle(onNow)}</Text> : null}
      </Animated.View>
    </Portal>
  );
};

// ---- the screen ----

/**
 * The Live tab (KageMobile.dc.html `isLive`): the playing channel with its program on top, then
 * genre chips and a guide of every channel's now / next (/ later in landscape). The player stays
 * put above the guide, which scrolls on its own (as on the web). The picture lives under the page
 * at the player box, so full screen is the same player growing to the window: no reload.
 */
export const LiveScreen = () => {
  const api = useApi();
  const offline = useOffline();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { width, height } = useWindowDimensions();
  const portrait = height > width;

  const { data, error, refetch } = useQuery({
    queryKey: ['live-channels'],
    queryFn: () => api.liveChannels(),
    enabled: !offline,
    refetchInterval: 5 * 60_000,
  });
  const { want, programs, version } = useLivePrograms(api, data?.guideVersion ?? '');

  const [now, setNow] = useState(() => Date.now());
  const [genre, setGenre] = useState('all');
  /** A provider ("Pluto TV", "Plex", an IPTV source), as on the web's source dropdown. */
  const [sourceFilter, setSourceFilter] = useState('all');
  const [sourceSheet, setSourceSheet] = useState(false);
  const [favOnly, setFavOnly] = useState(false);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [focused, setFocused] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [fsWanted, setFullscreen] = useState(false);
  const [controlsHidden, setControlsHidden] = useState(false);
  /** Bumped by every touch in full screen: restarts the controls' hide timer. */
  const [touches, setTouches] = useState(0);
  const [cc, setCc] = useState(false);
  const [tracks, setTracks] = useState<IVideoTrack[]>([]);
  const [status, setStatus] = useState<VideoStatus>('idle');
  const [playError, setPlayError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Channels that turned out to need another way than their `stream` kind (this visit). */
  const [modes, setModes] = useState<Record<string, LiveMode>>({});
  const [behind, setBehind] = useState(false);
  const [sheet, setSheet] = useState<ISheetTarget | null>(null);
  const [heroRow, setHeroRow] = useState<LayoutRectangle | null>(null);
  const [box, setBox] = useState<LayoutRectangle | null>(null);

  const videoRef = useRef<IVideoSurfaceHandle>(null);
  const listRef = useRef<FlatList<ListItem>>(null);
  const edgeGap = useRef<number | null>(null);
  const pausedRef = useRef(paused);
  useEffect(() => { pausedRef.current = paused; });

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    const sub = AppState.addEventListener('change', (next) => setAppActive(next === 'active'));
    SecureStore.getItemAsync(CHANNEL_KEY).then((id) => { if (id) setChannelId((current) => current ?? id); }).catch(() => {});
    return () => {
      clearInterval(tick);
      sub.remove();
    };
  }, []);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    setNow(Date.now());
    return () => {
      setFocused(false);
      setFullscreen(false);
    };
  }, []));

  // ---- channels shown ----
  const allChannels = useMemo(() => data?.channels ?? [], [data]);
  const sourceNames = useMemo(() => new Map((data?.sources ?? []).map((source) => [source.id, source.name])), [data]);
  const genres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const channel of allChannels) if (channel.group) counts.set(channel.group, (counts.get(channel.group) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, GENRES_MAX).map(([name]) => name);
  }, [allChannels]);
  const activeGenre = genre !== 'all' && genres.includes(genre) ? genre : 'all';
  const hasFavorites = allChannels.some((channel) => channel.favorite);
  const sourceOf = useCallback((channel: ILiveTvChannel) => sourceShort(sourceNames.get(channel.sourceId) ?? ''), [sourceNames]);
  const sourceOptions = useMemo(() => [...new Set(allChannels.map(sourceOf))].filter(Boolean), [allChannels, sourceOf]);
  const activeSource = sourceFilter !== 'all' && sourceOptions.includes(sourceFilter) ? sourceFilter : 'all';
  const channels = useMemo(() => allChannels.filter((channel) => (activeGenre === 'all' || channel.group === activeGenre)
    && (activeSource === 'all' || sourceOf(channel) === activeSource)
    && (!favOnly || channel.favorite)), [allChannels, activeGenre, activeSource, sourceOf, favOnly]);
  const channelById = useMemo(() => new Map(allChannels.map((channel) => [channel.id, channel])), [allChannels]);
  const current = (channelId ? channelById.get(channelId) : undefined) ?? channels[0] ?? allChannels[0] ?? null;

  // ---- the stream ----
  const streaming = focused && appActive && !offline && Boolean(current);
  const currentId = current?.id ?? null;
  // An HLS playlist, an MPEG-TS stream Media3 plays as it comes, or the server's ffmpeg copy of it.
  const mode: LiveMode = (currentId && modes[currentId]) || current?.stream || 'hls';
  // Props go to the native view on every render; it loads only when the address changes.
  const source = streaming && currentId ? {
    uri: `${api.liveStreamUrl(currentId, mode)}${attempt ? `?try=${attempt}` : ''}`,
    headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined,
    hls: mode !== 'ts',
  } : null;

  /** The stream failed: try the other way when the server says so (415 / 409), ffmpeg's copy when a TS stream won't play. */
  const streamFailed = (message: string, httpStatus?: number) => {
    const next: LiveMode | null = mode === 'hls'
      ? (httpStatus === 415 ? 'ts' : null)
      : mode === 'ts'
        ? (httpStatus === 409 ? 'hls' : httpStatus ? null : 'remux')
        : null;
    if (next && currentId) setModes((prev) => ({ ...prev, [currentId]: next }));
    else setPlayError(message);
  };
  const retry = () => {
    // From the start: the channel's own way first.
    if (currentId) setModes(({ [currentId]: _dropped, ...rest }) => rest);
    setAttempt((n) => n + 1);
  };

  // A new channel (or a retry): its own state, and its live edge measured again.
  const streamUri = source?.uri ?? null;
  const [shownUri, setShownUri] = useState<string | null>(null);
  if (streamUri !== shownUri) {
    setShownUri(streamUri);
    setBehind(false);
    setPlayError(null);
    setTracks([]);
    setStatus(streamUri ? 'buffering' : 'idle');
  }
  useEffect(() => { edgeGap.current = null; }, [streamUri]);

  const tune = useCallback((id: string) => {
    setChannelId(id);
    setPaused(false);
    setAttempt(0);
    setSheet(null);
    void SecureStore.setItemAsync(CHANNEL_KEY, id).catch(() => {});
  }, []);

  const step = (by: number) => {
    const list = channels.length ? channels : allChannels;
    if (!list.length) return;
    const at = current ? list.findIndex((channel) => channel.id === current.id) : -1;
    tune(list[at < 0 ? 0 : (at + by + list.length) % list.length].id);
  };

  const togglePlay = () => setPaused((value) => !value);
  const goLive = () => {
    setPaused(false);
    setBehind(false);
    void videoRef.current?.seekToLive().catch(() => {});
  };

  const textTrack = (list: IVideoTrack[]) => {
    const text = list.filter((track) => track.type === 'text' && track.supported);
    return text.find((track) => track.language?.startsWith('en')) ?? text[0];
  };
  const toggleCc = () => {
    if (cc) {
      setCc(false);
      void videoRef.current?.selectText(null).catch(() => {});
      return;
    }
    const track = textTrack(tracks);
    if (!track) {
      toast('This channel has no captions');
      return;
    }
    setCc(true);
    void videoRef.current?.selectText(track.id).catch(() => {});
  };
  // Captions stay on from channel to channel.
  useEffect(() => {
    if (!cc || tracks.some((track) => track.type === 'text' && track.selected)) return;
    const track = textTrack(tracks);
    if (track) void videoRef.current?.selectText(track.id).catch(() => {});
  }, [cc, tracks]);

  const favoriteToggle = (channel: ILiveTvChannel) => {
    const favorite = !channel.favorite;
    queryClient.setQueryData<ILiveTvChannels>(['live-channels'], (prev) => (prev
      ? { ...prev, channels: prev.channels.map((item) => (item.id === channel.id ? { ...item, favorite } : item)) }
      : prev));
    api.liveFavoriteSet(channel.id, favorite).catch(() => {
      toast('Couldn’t save the favorite');
      void refetch();
    });
  };

  // ---- programs for the rows on screen (and the playing channel) ----
  const visibleIds = useRef<string[]>([]);
  const wantTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wantRef = useRef(want);
  useEffect(() => { wantRef.current = want; });
  // FlatList wants the same function for its whole life.
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    visibleIds.current = viewableItems.map((token) => token.item as ListItem).filter((item): item is ILiveTvChannel => 'id' in item).map((item) => item.id);
    if (wantTimer.current) clearTimeout(wantTimer.current);
    wantTimer.current = setTimeout(() => wantRef.current(visibleIds.current), 120);
  });
  useEffect(() => () => { if (wantTimer.current) clearTimeout(wantTimer.current); }, []);
  useEffect(() => {
    if (offline) return;
    want([...(currentId ? [currentId] : []), ...visibleIds.current]);
  }, [currentId, now, offline, want]);

  // ---- full screen ----
  const fullscreen = fsWanted && focused && !offline && Boolean(current);
  useEffect(() => {
    if (!fullscreen) return undefined;
    chromeHide(true);
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setFullscreen(false);
      return true;
    });
    return () => {
      sub.remove();
      chromeHide(false);
      void ScreenOrientation.unlockAsync();
    };
  }, [fullscreen]);
  // Full screen controls hide after a few seconds untouched (not while paused).
  const controls = !fullscreen || paused || !controlsHidden;
  useEffect(() => {
    if (!fullscreen || paused || controlsHidden) return undefined;
    const timer = setTimeout(() => setControlsHidden(true), CONTROLS_HIDE_MS);
    return () => clearTimeout(timer);
  }, [fullscreen, paused, controlsHidden, touches]);
  const poke = () => {
    setControlsHidden(false);
    setTouches((n) => n + 1);
  };

  // ---- layout (the design's flex-wrap row: player 440 px+ up to 560 / full width, info 300 px+) ----
  const avail = width - PAD * 2;
  const playerMax = portrait ? avail : 560;
  const oneLine = avail >= 440 + 300 + HERO_GAP;
  const playerW = Math.round(oneLine ? Math.min(playerMax, 440 + (avail - 768) / 2) : Math.min(playerMax, avail));
  const playerH = Math.round((playerW * 9) / 16);
  const slots = portrait ? 2 : 3;
  const columns = portrait ? [200, 1.2, 1] : [220, 1.3, 1, 1];

  const heroProgram = current ? programsFrom(current, programs(current.id), now).find((program) => program.start <= now) : undefined;
  const heroEpisode = heroProgram ? episodeLabel(heroProgram) : null;
  const heroPct = heroProgram ? `${progressOf(heroProgram, now) * 100}%` as const : '0%';
  const heroRange = heroProgram ? `${clockText(heroProgram.start)} – ${clockText(heroProgram.stop)}` : '';
  const atLive = !paused && !behind;

  const sheetChannel = sheet ? channelById.get(sheet.channelId) ?? null : null;
  const sheetPrograms = sheetChannel ? programs(sheetChannel.id) : undefined;
  const sheetProgram = sheetPrograms?.find((program) => program.start === sheet?.start) ?? null;
  const sheetOnNow = sheetChannel ? programsFrom(sheetChannel, sheetPrograms, now).find((program) => program.start <= now) : undefined;

  const items = useMemo<ListItem[]>(() => [BAR, ...channels], [channels]);
  const onProgram = useCallback((target: ISheetTarget) => setSheet(target), []);

  const renderItem = ({ item }: { item: ListItem }) => {
    if (!('id' in item)) {
      return (
        <View style={styles.bar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {sourceOptions.length > 1 ? (
              <>
                <Chip label={activeSource === 'all' ? 'All sources' : activeSource} menu on={activeSource !== 'all'} onPress={() => setSourceSheet(true)} />
                <View style={styles.chipDivider} />
              </>
            ) : null}
            <Chip label="All" on={activeGenre === 'all' && !favOnly} onPress={() => { setGenre('all'); setFavOnly(false); }} />
            {hasFavorites || favOnly ? <Chip label="Favorites" star on={favOnly} onPress={() => setFavOnly((value) => !value)} /> : null}
            {genres.map((name) => <Chip key={name} label={name} on={activeGenre === name} onPress={() => setGenre(activeGenre === name ? 'all' : name)} />)}
          </ScrollView>
          <View style={styles.heads}>
            <Text style={[styles.head, { width: columns[0] }]}>Channel</Text>
            <Text style={[styles.head, styles.headSlot, { flex: columns[1], color: colors.accent }]} numberOfLines={1}>Now · {clockText(now)}</Text>
            <Text style={[styles.head, styles.headSlot, { flex: columns[2] }]}>Next</Text>
            {portrait ? null : <Text style={[styles.head, styles.headSlot, { flex: columns[3] }]}>Later</Text>}
          </View>
        </View>
      );
    }
    return (
      <ChannelRow
        channel={item}
        programs={programs(item.id)}
        loaded={programs(item.id) !== undefined}
        now={now}
        selected={item.id === current?.id}
        slots={slots}
        sourceName={sourceShort(sourceNames.get(item.sourceId) ?? '')}
        columns={columns}
        onTune={tune}
        onProgram={onProgram}
      />
    );
  };

  const controlsBox = current ? (
    <View
      style={{ width: playerW, height: playerH }}
      onLayout={(event) => setBox(event.nativeEvent.layout)}
    >
      <CornerMask width={playerW} height={playerH} radius={14} />
      <Pressable style={StyleSheet.absoluteFill} onPress={() => setFullscreen(true)} accessibilityLabel="Full screen" />
      {playError ? (
        <View style={styles.boxMessage}>
          <Text style={styles.boxMessageText}>Couldn’t play this channel</Text>
          <Pressable onPress={retry} style={styles.retry} accessibilityRole="button">
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : status === 'buffering' && !paused ? (
        <View style={styles.boxMessage} pointerEvents="none"><ActivityIndicator color={colors.accent} /></View>
      ) : null}
      <LinearGradient colors={['#000000a6', '#00000000']} style={styles.boxTop} pointerEvents="none">
        <LiveBadge paused={paused} atLive={atLive} />
      </LinearGradient>
      <LinearGradient colors={['#00000000', '#000000e6']} style={styles.boxBottom} pointerEvents="box-none">
        <View style={styles.boxTrack} pointerEvents="none"><View style={[styles.boxFill, { width: heroPct }]} /></View>
        <View style={styles.boxControls}>
          <PlayButton paused={paused} size={44} onPress={togglePlay} />
          <Text style={styles.boxTime} numberOfLines={1}>{heroRange}</Text>
          {paused || behind ? (
            <Pressable onPress={goLive} style={({ pressed }) => [styles.goLive, pressed && { backgroundColor: '#ffffff33' }]} accessibilityRole="button">
              <Text style={styles.goLiveText}>Go live</Text>
            </Pressable>
          ) : null}
          <View style={styles.boxRight}>
            <IconButton label={cc ? 'Captions off' : 'Captions on'} onPress={toggleCc}><CcIcon color={cc ? colors.accent : colors.text1} /></IconButton>
            <IconButton label="Full screen" onPress={() => setFullscreen(true)}><ExpandIcon /></IconButton>
          </View>
        </View>
      </LinearGradient>
      <View style={styles.boxOutline} pointerEvents="none" />
    </View>
  ) : null;

  // Fixed above the guide (not its list header), so the player never scrolls away.
  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Live</Text>
        {data && !offline ? <Text style={styles.count}>{`${channels.length.toLocaleString('en-US')} channels`}</Text> : null}
        <AvatarMenu style={{ marginLeft: 'auto' }} />
      </View>
      {offline ? (
        <View style={styles.offline}>
          <Text style={styles.offlineTitle}>Live TV needs a connection</Text>
          <Text style={styles.offlineText}>Channels stream from your server, so they can’t be downloaded. Your downloads are still in Downloads.</Text>
        </View>
      ) : !data ? (
        <LoadState error={error ? 'Couldn’t load the channels.' : null} onRetry={() => void refetch()} style={{ paddingVertical: 80 }} />
      ) : !allChannels.length ? (
        <EmptyBox style={{ marginHorizontal: PAD, marginTop: 24 }}>
          <Text style={styles.emptyText}>No channels yet. An admin can add Live TV sources in Kage on the web, under Settings → Live TV.</Text>
        </EmptyBox>
      ) : current ? (
        <View style={styles.hero} onLayout={(event) => setHeroRow(event.nativeEvent.layout)}>
          {controlsBox}
          <View style={{ width: oneLine ? avail - HERO_GAP - playerW : avail }}>
            <View style={styles.infoTop}>
              <ChannelLogo channel={current} width={56} height={40} radius={6} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.infoName} numberOfLines={1}>{current.name}</Text>
                <Text style={styles.infoSource} numberOfLines={1}>{sourceNames.get(current.sourceId) ?? ''}</Text>
              </View>
              <IconButton label={current.favorite ? 'Remove from favorites' : 'Add to favorites'} onPress={() => favoriteToggle(current)}>
                <Text style={[styles.star, { color: current.favorite ? colors.accent : colors.text3 }]}>★</Text>
              </IconButton>
              <IconButton label="Previous channel" onPress={() => step(-1)}><ChevronUp /></IconButton>
              <IconButton label="Next channel" onPress={() => step(1)}><ChevronDown /></IconButton>
            </View>
            <Text style={styles.infoTitle}>{heroProgram ? programTitle(heroProgram) : 'No guide info'}</Text>
            {heroEpisode ? <Text style={styles.infoEpisode}>{heroEpisode}</Text> : null}
            {heroProgram ? (
              <View style={styles.infoMeta}>
                <Text style={styles.infoMetaText}>{heroRange}</Text>
                <View style={styles.infoTrack}><View style={[styles.infoFill, { width: heroPct }]} /></View>
                <Text style={styles.infoMetaText}>{minutesLeftText(heroProgram.stop, now)}</Text>
              </View>
            ) : null}
            {heroProgram?.desc ? <Text style={styles.infoDesc} numberOfLines={3}>{heroProgram.desc}</Text> : null}
          </View>
        </View>
      ) : null}
    </View>
  );

  // The picture: under the page at the player box; the whole window in full screen.
  const placed = heroRow && box;
  const video = current && !offline && (placed || fullscreen) ? (
    <View
      pointerEvents="none"
      style={[
        fullscreen
          ? { left: 0, top: 0, right: 0, bottom: 0, zIndex: 20 }
          : { left: heroRow!.x + box!.x, top: heroRow!.y + box!.y, width: playerW, height: playerH, zIndex: 0 },
        { position: 'absolute', backgroundColor: '#000' },
      ]}
    >
      <VideoSurface
        ref={videoRef}
        style={StyleSheet.absoluteFill}
        source={source}
        paused={paused}
        onStatus={(next, _isPlaying, systemPaused) => {
          setStatus(next);
          if (next === 'ready') setPlayError(null);
          // The provider ended the MPEG-TS stream (it never ends by itself): join it again.
          if (next === 'ended' && mode === 'ts') setAttempt((n) => n + 1);
          // Paused by Android (headphones unplugged, audio focus lost): the button follows.
          if (systemPaused && !pausedRef.current) setPaused(true);
        }}
        onProgress={({ positionSeconds, durationSeconds }) => {
          if (!durationSeconds || pausedRef.current) return;
          const gap = durationSeconds - positionSeconds;
          if (edgeGap.current === null || gap < edgeGap.current) edgeGap.current = gap;
          const late = gap - edgeGap.current > BEHIND_S;
          setBehind((was) => (was === late ? was : late));
        }}
        onTracks={setTracks}
        onError={(message, _code, httpStatus) => streamFailed(message, httpStatus)}
      />
    </View>
  ) : null;

  return (
    <View style={styles.screen}>
      {video}
      {header}
      <FlatList
        ref={listRef}
        style={styles.list}
        data={offline || !current ? [] : items}
        extraData={`${version}|${now}|${current?.id}|${slots}`}
        keyExtractor={(item: ListItem) => ('id' in item ? item.id : item.key)}
        renderItem={renderItem}
        stickyHeaderIndices={offline || !current ? undefined : [0]}
        ListFooterComponent={!offline && current && !channels.length ? (
          <View style={styles.noMatch}>
            <Text style={styles.noMatchText}>No channels match.</Text>
            <Pressable onPress={() => { setGenre('all'); setFavOnly(false); setSourceFilter('all'); }} hitSlop={8}><Text style={styles.noMatchClear}>Clear filters</Text></Pressable>
          </View>
        ) : undefined}
        contentContainerStyle={{ paddingBottom: 36 }}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 1 }}
        initialNumToRender={12}
        windowSize={9}
        // Android's default (true) crashes the new architecture with a sticky header: "addViewAt:
        // failed to insert view … at index 5" when the list mounts. The window above already keeps
        // the rows rendered to what's near the screen.
        removeClippedSubviews={false}
      />

      {fullscreen && current ? (
        <View style={styles.fs}>
          <StatusBar hidden />
          <NavigationBar hidden />
          <Pressable style={StyleSheet.absoluteFill} onPress={() => (controls ? togglePlay() : poke())} accessibilityLabel={paused ? 'Play' : 'Pause'} />
          {status === 'buffering' && !paused && !playError ? (
            <View style={styles.fsCenter} pointerEvents="none"><ActivityIndicator size="large" color={colors.accent} /></View>
          ) : null}
          {playError ? (
            <View style={styles.fsCenter} pointerEvents="box-none">
              <Text style={styles.boxMessageText}>Couldn’t play this channel</Text>
              <Pressable onPress={retry} style={styles.retry} accessibilityRole="button">
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : null}
          {controls ? (
            <>
              <LinearGradient colors={['#000000cc', '#00000000']} style={styles.fsTopShade} pointerEvents="none" />
              <LinearGradient colors={['#00000000', '#000000e6']} style={styles.fsBottomShade} pointerEvents="none" />
              <View style={styles.fsTop}>
                <IconButton label="Exit full screen" onPress={() => setFullscreen(false)}><BackIcon size={24} /></IconButton>
                <View style={{ gap: 4, paddingTop: 4, flex: 1, minWidth: 0 }}>
                  <Text style={styles.fsTitle} numberOfLines={1}>{heroProgram ? programTitle(heroProgram) : current.name}</Text>
                  <Text style={styles.fsSub} numberOfLines={1}>
                    {current.name}
                    {heroEpisode ? <Text style={{ color: colors.text3 }}>{'  ·  '}</Text> : null}
                    {heroEpisode ?? ''}
                  </Text>
                </View>
              </View>
              <View style={styles.fsBottom}>
                {heroProgram ? (
                  <View style={styles.fsTimes}>
                    <Text style={styles.fsTime}>{clockText(heroProgram.start)}</Text>
                    <Text style={styles.fsTime}>{clockText(heroProgram.stop)}</Text>
                  </View>
                ) : null}
                <View style={styles.fsTrack}><View style={[styles.fsFill, { width: heroPct }]} /></View>
                <View style={styles.fsControls}>
                  <PlayButton paused={paused} size={52} onPress={() => { togglePlay(); poke(); }} />
                  <Pressable onPress={() => { goLive(); poke(); }} style={{ marginLeft: 12 }} accessibilityRole="button" accessibilityLabel="Go live">
                    <LiveBadge paused={paused} atLive={atLive} />
                  </Pressable>
                  {heroProgram ? <Text style={styles.fsLeft}>{minutesLeftText(heroProgram.stop, now)}</Text> : null}
                  <View style={styles.fsRight}>
                    <IconButton label={cc ? 'Captions off' : 'Captions on'} onPress={() => { toggleCc(); poke(); }}><CcIcon color={cc ? colors.accent : colors.text1} /></IconButton>
                    <IconButton label="Previous channel" onPress={() => { step(-1); poke(); }}><ChevronUp color={colors.text1} /></IconButton>
                    <IconButton label="Next channel" onPress={() => { step(1); poke(); }}><ChevronDown color={colors.text1} /></IconButton>
                  </View>
                </View>
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      <ProgramSheet
        channel={sheetChannel}
        program={sheetProgram}
        onNow={sheetOnNow}
        now={now}
        onWatch={() => { if (sheetChannel) tune(sheetChannel.id); }}
        onClose={() => setSheet(null)}
      />
      <ListSheet
        visible={sourceSheet}
        title="Source"
        rows={[
          { key: 'all', label: 'All sources', radio: true, on: activeSource === 'all', onPress: () => { setSourceFilter('all'); setSourceSheet(false); } },
          ...sourceOptions.map((name) => ({
            key: name,
            label: name,
            right: String(allChannels.filter((channel) => sourceOf(channel) === name).length),
            radio: true,
            on: activeSource === name,
            onPress: () => { setSourceFilter(name); setSourceSheet(false); },
          })),
        ]}
        onClose={() => setSourceSheet(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, overflow: 'hidden' },
  header: { zIndex: 1 },
  list: { flex: 1, zIndex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 12, paddingRight: 24, paddingBottom: 8, paddingLeft: PAD },
  title: { fontFamily: fonts.display, fontSize: 36, letterSpacing: -0.72, color: colors.text1 },
  count: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3, marginTop: 8 },
  offline: { marginVertical: 48, marginHorizontal: PAD, alignItems: 'center', gap: 8 },
  offlineTitle: { fontFamily: fonts.uiSemi, fontSize: 17, color: colors.text1, textAlign: 'center' },
  offlineText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 20, color: colors.text2, maxWidth: 380, textAlign: 'center' },
  emptyText: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: colors.text2, textAlign: 'center' },

  hero: { flexDirection: 'row', flexWrap: 'wrap', gap: HERO_GAP, paddingTop: 8, paddingHorizontal: PAD, paddingBottom: 24, alignItems: 'flex-start' },
  boxMessage: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 12 },
  boxMessageText: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  retry: { height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#ffffff1f', justifyContent: 'center' },
  retryText: { fontFamily: fonts.uiMedium, fontSize: 14, color: colors.text1 },
  boxTop: { position: 'absolute', left: 0, right: 0, top: 0, paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  boxBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 40, paddingHorizontal: 12, paddingBottom: 8, gap: 6, borderBottomLeftRadius: 14, borderBottomRightRadius: 14 },
  boxTrack: { height: 4, borderRadius: 2, backgroundColor: '#ffffff2e', marginHorizontal: 6, overflow: 'hidden' },
  boxFill: { height: '100%', borderRadius: 2, backgroundColor: colors.accent },
  boxControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  boxTime: { fontFamily: fonts.mono, fontSize: 12, color: colors.body, marginLeft: 10, flexShrink: 1 },
  boxRight: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center' },
  boxOutline: { ...StyleSheet.absoluteFill, borderRadius: 14, borderWidth: 1, borderColor: '#ffffff14' },
  goLive: { marginLeft: 8, height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: '#ffffff1f', justifyContent: 'center' },
  goLiveText: { fontFamily: fonts.uiMedium, fontSize: 13, color: colors.text1 },
  playBtn: { backgroundColor: colors.text1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 24, paddingHorizontal: 9, borderRadius: 4 },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontFamily: fonts.monoMedium, fontSize: 11, letterSpacing: 0.66 },

  infoTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  infoName: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  infoSource: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, marginTop: 3 },
  star: { fontSize: 18 },
  infoTitle: { fontFamily: fonts.display, fontSize: 30, lineHeight: 33, letterSpacing: -0.6, color: colors.text1, marginTop: 18, marginBottom: 6 },
  infoEpisode: { fontFamily: fonts.ui, fontSize: 16, color: colors.body, marginBottom: 12 },
  infoMeta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 8, marginBottom: 12 },
  infoMetaText: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  infoTrack: { width: 120, height: 4, borderRadius: 2, backgroundColor: colors.surface3, overflow: 'hidden' },
  infoFill: { height: '100%', borderRadius: 2, backgroundColor: colors.accent },
  infoDesc: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: colors.text2 },

  logoTile: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 3, flexShrink: 0, overflow: 'hidden' },
  logoImage: { width: '100%', height: '100%' },
  logoText: { fontFamily: fonts.display, color: colors.text2 },

  bar: { backgroundColor: '#0B0B0Df0', borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.surface2 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: PAD },
  chip: { height: 40, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipText: { fontFamily: fonts.ui, fontSize: 14 },
  chipDivider: { width: 1, height: 20, backgroundColor: colors.line, marginHorizontal: 2 },
  heads: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 32, paddingHorizontal: PAD },
  head: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.88, textTransform: 'uppercase', color: colors.text3 },
  headSlot: { paddingLeft: 14, minWidth: 0 },

  row: { flexDirection: 'row', gap: 8, height: ROW_H, paddingHorizontal: PAD, borderBottomWidth: 1, borderBottomColor: colors.surface1 },
  rowBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: colors.accent },
  rowChannel: { flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  rowName: { fontFamily: fonts.ui, fontSize: 15 },
  rowSourceLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  rowSource: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3, flexShrink: 1 },
  slot: { marginVertical: 6, borderRadius: 8, paddingHorizontal: 14, justifyContent: 'center', gap: 3, minWidth: 0, overflow: 'hidden' },
  slotHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10, minWidth: 0 },
  slotTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1, flexShrink: 1, minWidth: 0 },
  slotTime: { marginLeft: 'auto', fontFamily: fonts.mono, fontSize: 11, color: colors.text2, flexShrink: 0 },
  slotMuted: { fontFamily: fonts.ui, color: colors.text3 },
  slotEpisode: { fontFamily: fonts.ui, fontSize: 13, color: colors.text2 },
  slotEmpty: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  slotProgress: { position: 'absolute', left: 0, bottom: 0, height: 3 },
  slotRing: { ...StyleSheet.absoluteFill, borderRadius: 8, borderWidth: 1, borderColor: '#E8BC5A80' },

  noMatch: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 40, paddingHorizontal: PAD },
  noMatchText: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2 },
  noMatchClear: { fontFamily: fonts.ui, fontSize: 15, color: colors.accent, paddingVertical: 10, paddingHorizontal: 4 },

  sheet: {
    position: 'absolute', bottom: 0, gap: 8, backgroundColor: colors.surface1, borderWidth: 1, borderBottomWidth: 0, borderColor: colors.line,
    borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 8, paddingHorizontal: 24,
  },
  sheetHandleRow: { alignItems: 'center', paddingBottom: 8 },
  sheetHandle: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.line },
  sheetChannel: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3 },
  sheetTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 28, color: colors.text1 },
  sheetEpisode: { fontFamily: fonts.ui, fontSize: 15, color: colors.body },
  sheetTimes: { flexDirection: 'row', gap: 10 },
  sheetTime: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  sheetDesc: { marginTop: 4, fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: colors.text2 },
  sheetButtons: { flexDirection: 'row', gap: 10, marginTop: 12 },
  sheetWatch: { flex: 1, height: 52, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  sheetWatchText: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.onAccent },
  sheetClose: { height: 52, paddingHorizontal: 22, borderRadius: 12, backgroundColor: colors.surface3, justifyContent: 'center' },
  sheetCloseText: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  sheetOnNow: { marginTop: 4, fontFamily: fonts.ui, fontSize: 13, color: colors.text3, textAlign: 'center' },

  fs: { ...StyleSheet.absoluteFill, zIndex: 30 },
  fsCenter: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 12 },
  fsTopShade: { position: 'absolute', left: 0, right: 0, top: 0, height: 160 },
  fsBottomShade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 220 },
  fsTop: { position: 'absolute', left: 0, right: 0, top: 0, paddingVertical: 24, paddingHorizontal: 28, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  fsTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 25, color: colors.text1 },
  fsSub: { fontFamily: fonts.ui, fontSize: 14, color: colors.body },
  fsBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 28, paddingBottom: 28 },
  fsTimes: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  fsTime: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
  fsTrack: { height: 5, borderRadius: 3, backgroundColor: '#ffffff2e', overflow: 'hidden' },
  fsFill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  fsControls: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14 },
  fsLeft: { fontFamily: fonts.mono, fontSize: 14, color: colors.text1, marginLeft: 10 },
  fsRight: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 },
});
