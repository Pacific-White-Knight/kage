import { ComponentRef, useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, SharedValue, SlideInDown, SlideOutDown, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient as SvgLinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Icon } from '@/components/Icon';
import { Lyrics } from '@/components/Lyrics';
import { Art } from '@/components/ui';
import { clockText } from '@/lib/format';
import { useAlbumDetail, useLibrary } from '@/lib/data';
import { useLikes } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { usePlayer, useProgress } from '@/lib/player';
import { useRadio } from '@/lib/radio';
import { useUi } from '@/lib/ui';
import { AudioEngine, EngineQuality } from '@modules/audio-engine';
import { colors, fonts } from '@/theme';

/** Genres treated as instrumental for the lyrics empty state. */
const INSTRUMENTAL = /^(instrumental|post-?rock|lo-?fi|ambient|classical|score|soundtrack|chillhop)$/i;

const FALLBACK_TINT = '#5a4a2a';

// ---------- background glow ----------

const Glow = ({ color }: { color: string }) => (
  <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
    <Defs>
      <RadialGradient id="np" cx="50%" cy="28%" rx="110%" ry="65%" fx="50%" fy="28%">
        <Stop offset="0" stopColor={color} stopOpacity={0.6} />
        <Stop offset="0.75" stopColor={color} stopOpacity={0} />
      </RadialGradient>
    </Defs>
    <Rect x="0" y="0" width="100%" height="100%" fill="url(#np)" />
  </Svg>
);

/** Soft pulse behind the art while playing. */
const ArtGlow = ({ color, playing }: { color: string; playing: boolean }) => {
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (playing) pulse.value = withRepeat(withTiming(1, { duration: 3400, easing: Easing.inOut(Easing.ease) }), -1, true);
    else {
      cancelAnimation(pulse);
      pulse.value = withTiming(0, { duration: 400 });
    }
    return () => cancelAnimation(pulse);
  }, [playing, pulse]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.45 + pulse.value * 0.45,
    transform: [{ scale: 0.94 + pulse.value * 0.12 }],
  }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: -40, left: -40, right: -40, bottom: -40 }, style]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={0.75} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#glow)" />
      </Svg>
    </Animated.View>
  );
};

// ---------- visualizer ----------

const BAR_COUNT = 30;

/** One bar, scaled by its band's level from the engine's spectrum tap (smoothed a little). */
const VizBar = ({ i, bands }: { i: number; bands: SharedValue<number[]> }) => {
  const style = useAnimatedStyle(() => ({
    // Linear glide to each new frame (one frame ≈ 33 ms), so the screen animates at its full rate.
    transform: [{ scaleY: withTiming(Math.max(0.05, bands.get()[i] ?? 0), { duration: 40, easing: Easing.linear }) }],
  }));
  return (
    <Animated.View style={[{ flex: 1, height: '100%', borderRadius: 3, overflow: 'hidden', transformOrigin: 'bottom' }, style]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <SvgLinearGradient id={`b${i}`} x1="0" y1="1" x2="0" y2="0">
            <Stop offset="0" stopColor={colors.accent} />
            <Stop offset="1" stopColor="#f0d9a0" />
          </SvgLinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#b${i})`} />
      </Svg>
    </Animated.View>
  );
};

/**
 * The design's visualizer, driven by the real audio: the engine computes 30 frequency bands
 * (~30/s) only while this is on screen.
 */
const Visualizer = ({ playing }: { playing: boolean }) => {
  const bands = useSharedValue<number[]>(new Array(BAR_COUNT).fill(0.05));
  useEffect(() => {
    void AudioEngine.setSpectrum(true).catch(() => {});
    const sub = AudioEngine.addListener('onSpectrum', (info) => { bands.set(info.bands); });
    return () => {
      sub.remove();
      void AudioEngine.setSpectrum(false).catch(() => {});
    };
  }, [bands]);
  useEffect(() => {
    if (!playing) bands.set(new Array(BAR_COUNT).fill(0.05));
  }, [playing, bands]);
  const bars = Array.from({ length: BAR_COUNT }, (_, i) => i);
  return (
    <View style={{ width: '100%', height: '100%', justifyContent: 'center', gap: 6 }}>
      <View style={{ height: '52%', flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
        {bars.map((i) => <VizBar key={i} i={i} bands={bands} />)}
      </View>
      <View style={{ height: '22%', flexDirection: 'row', alignItems: 'flex-end', gap: 4, transform: [{ scaleY: -1 }], opacity: 0.18 }}>
        {bars.map((i) => <VizBar key={i} i={i} bands={bands} />)}
      </View>
    </View>
  );
};

// ---------- audiobooks: speed + sleep timer ----------

const SPEEDS = [0.75, 1, 1.1, 1.25, 1.5, 1.75, 2];
const SLEEP_STEPS = [0, 15, 30, 60, -1];

const speedText = (speed: number) => `${Math.round(speed * 100) / 100}×`;

/** Moon button: taps step through off → 15 → 30 → 60 min → end of part; shows what's left. */
const SleepButton = () => {
  const player = usePlayer();
  const { flash } = useUi();
  // A clock for the countdown, ticking only while a timed sleep is set.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!player.sleepAt) return undefined;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [player.sleepAt]);
  const left = player.sleepAt ? Math.max(0, player.sleepAt - now) : 0;
  const on = !!player.sleepAt || player.sleepEndOfPart;
  const step = () => {
    // The step we're on: end of part, the timed step that fits what's left, or off.
    const minutesLeft = left / 60_000;
    const current = player.sleepEndOfPart ? -1 : player.sleepAt ? SLEEP_STEPS.find((m) => m > 0 && m >= minutesLeft - 0.5) ?? 60 : 0;
    const next = SLEEP_STEPS[(SLEEP_STEPS.indexOf(current) + 1) % SLEEP_STEPS.length];
    player.setSleep(next);
    flash(next === 0 ? 'Sleep timer off' : next === -1 ? 'Stopping at the end of this part' : `Stopping in ${next} min`);
  };
  return (
    <Pressable onPress={step} style={[styles.modeBtn, styles.wideBtn, on && { backgroundColor: colors.accentTintSoft }]} accessibilityLabel="Sleep timer">
      <Icon name="moon" size={20} color={on ? colors.accent : colors.text2} />
      {player.sleepEndOfPart ? <Text style={styles.sleepText}>part</Text> : null}
      {player.sleepAt ? <Text style={styles.sleepText}>{clockText(left)}</Text> : null}
    </Pressable>
  );
};

// ---------- seek bar ----------

const SeekBar = ({ onQuality, qualityLabel }: { onQuality: () => void; qualityLabel: string }) => {
  const player = usePlayer();
  const { positionMs, durationMs } = useProgress();
  const total = durationMs || player.track?.durationMs || 0;
  const [drag, setDrag] = useState<number | null>(null);
  const box = useRef<{ x: number; width: number }>({ x: 0, width: 1 });
  const view = useRef<ComponentRef<typeof View>>(null);
  const shown = drag ?? (total > 0 ? Math.min(1, positionMs / total) : 0);

  const ratioAt = (e: GestureResponderEvent) => Math.max(0, Math.min(1, (e.nativeEvent.pageX - box.current.x) / box.current.width));

  return (
    <View style={{ paddingHorizontal: 28, paddingTop: 12 }}>
      <View
        ref={view}
        onLayout={() => view.current?.measure((_x, _y, width, _h, pageX) => { box.current = { x: pageX, width: Math.max(1, width) }; })}
        onStartShouldSetResponder={() => total > 0}
        onMoveShouldSetResponder={() => total > 0}
        onResponderGrant={(e) => {
          view.current?.measure((_x, _y, width, _h, pageX) => { box.current = { x: pageX, width: Math.max(1, width) }; });
          setDrag(ratioAt(e));
        }}
        onResponderMove={(e) => setDrag(ratioAt(e))}
        onResponderRelease={(e) => {
          const ratio = ratioAt(e);
          setDrag(null);
          player.seekTo(Math.round(ratio * total));
        }}
        onResponderTerminate={() => setDrag(null)}
        style={styles.seekHit}
      >
        <View style={styles.seekTrack}>
          <View style={[styles.seekFill, { width: `${shown * 100}%` }]} />
          <View style={[styles.seekKnob, { left: `${shown * 100}%` }]} />
        </View>
      </View>
      <View style={styles.timeRow}>
        <Text style={[styles.time, { minWidth: 40 }]}>{clockText(shown * total)}</Text>
        <Pressable onPress={onQuality} style={styles.qualChip}>
          <Text style={styles.qualText}>{qualityLabel}</Text>
        </Pressable>
        <Text style={[styles.time, { minWidth: 40, textAlign: 'right' }]}>-{clockText(Math.max(0, total - shown * total))}</Text>
      </View>
    </View>
  );
};

// ---------- screen ----------

/** Full-screen player (overlay above the tabs, like the design). */
export const NowPlaying = () => {
  const player = usePlayer();
  const { offline } = useLibrary();
  const radio = useRadio();
  const nav = useNav();
  const insets = useSafeAreaInsets();
  const { liked, toggle } = useLikes();
  const { setNowPlaying, openSheet, mode, setMode, flash } = useUi();
  const [quality, setQuality] = useState<EngineQuality>('original');
  const track = player.track;
  // Audio library parts (audiobooks, radio): albumId is the collection, not a music album.
  const isAudio = track?.kind === 'audio';
  const albumId = isAudio ? null : track?.albumId ?? null;

  const album = useAlbumDetail(albumId);

  useEffect(() => { AudioEngine.getQuality().then(setQuality).catch(() => {}); }, []);

  const artScale = useSharedValue(1);
  useEffect(() => {
    artScale.value = withTiming(player.playWhenReady ? 1 : 0.92, { duration: 400, easing: Easing.bezier(0.2, 0.8, 0.2, 1) });
  }, [player.playWhenReady, artScale]);
  const artStyle = useAnimatedStyle(() => ({ transform: [{ scale: artScale.value }] }));

  if (!track) return null;

  // −15 / +30 s: read the position from the engine (this screen doesn't re-render every second).
  const skipBy = (deltaMs: number) => {
    void AudioEngine.getState().then((state) => {
      const end = state.durationMs ? state.durationMs - 1000 : Number.MAX_SAFE_INTEGER;
      player.seekTo(Math.max(0, Math.min(end, state.positionMs + deltaMs)));
    }).catch(() => {});
  };

  const albumTrack = album.data?.tracks.find((t) => t.id === track.id);
  // The song's own art tint when it has one, else the album's.
  const tint = albumTrack?.coverColor || album.data?.coverColor || FALLBACK_TINT;
  // "MP3 · 120 MB" from the server; the library copy only knows the size.
  const summary = album.data?.audioSummary ?? '';
  const codec = summary.includes(' · ') ? summary.split(' · ')[0] : 'Original';
  const qualityLabel = quality === 'original' ? codec : `MP3 · ${quality}`;
  const genre = albumTrack?.genre ?? null;
  const instrumental = !!genre && INSTRUMENTAL.test(genre);
  const isLiked = liked.has(track.id);
  const source = player.source;
  const musicTrack = {
    id: track.id,
    title: track.title || '',
    duration: track.durationMs ? track.durationMs / 1000 : null,
    trackNumber: null,
    discNumber: null,
    genre,
    albumId: track.albumId || '',
    albumTitle: track.album || '',
    artistId: track.artistId || '',
    artistName: track.artist || '',
    coverUrl: track.coverPath,
    coverColor: albumTrack?.coverColor ?? album.data?.coverColor ?? null,
  };

  return (
    <Animated.View entering={SlideInDown.duration(280)} exiting={SlideOutDown.duration(220)} style={[styles.screen, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }]}>
      <Glow color={tint} />

      <View style={styles.topBar}>
        <Pressable onPress={() => setNowPlaying(false)} style={styles.roundBtn} accessibilityLabel="Close" hitSlop={4}>
          <Icon name="chevronDown" size={24} />
        </Pressable>
        <Pressable
          onPress={() => (source?.nav ? nav.openSource(source.nav) : openSheet({ kind: 'queue' }))}
          style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 2 }}
        >
          <Text style={styles.fromKicker} numberOfLines={1}>PLAYING FROM {(source?.kind || 'QUEUE').toUpperCase()}</Text>
          <Text style={styles.fromName} numberOfLines={1}>{source?.name || track.album || 'Your queue'}</Text>
        </Pressable>
        <Pressable
          onPress={() => (isAudio ? openSheet({ kind: 'queue' }) : openSheet({ kind: 'actions', target: { kind: 'track', track: musicTrack, fromNowPlaying: true } }))}
          style={styles.roundBtn}
          accessibilityLabel="More"
          hitSlop={4}
        >
          <Icon name="more" size={20} />
        </Pressable>
      </View>

      <View style={styles.stage}>
        {mode === 'art' ? (
          <View style={{ width: '100%', aspectRatio: 1 }}>
            <ArtGlow color={tint} playing={player.isPlaying} />
            <Animated.View style={[{ width: '100%', height: '100%' }, artStyle]}>
              <Art url={track.coverPath} title={track.album || track.title || ''} seed={track.albumId || undefined} radius={12} caption captionSize={28} fit={isAudio ? 'contain' : 'cover'} />
            </Animated.View>
          </View>
        ) : null}
        {mode === 'lyrics' ? <Lyrics trackId={track.id} artist={track.artist} instrumentalGenre={instrumental} /> : null}
        {mode === 'viz' ? <Visualizer playing={player.isPlaying} /> : null}
      </View>

      <View style={styles.infoRow}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={styles.npTitle} numberOfLines={1}>{track.title}</Text>
          <Pressable
            onPress={() => (isAudio ? track.albumId && nav.openAudio(track.albumId) : track.artistId && nav.openArtist(track.artistId))}
            hitSlop={4}
          >
            <Text style={styles.npArtist} numberOfLines={1}>{isAudio ? `${track.album} · ${player.index + 1} of ${player.queueLength}` : track.artist}</Text>
          </Pressable>
        </View>
        {isAudio ? null : (
          <Pressable onPress={() => toggle(musicTrack)} style={styles.roundBtn} accessibilityLabel={isLiked ? 'Remove from Liked' : 'Like'}>
            <Icon name="heart" size={24} color={isLiked ? colors.accent : colors.text1} filled={isLiked} />
          </Pressable>
        )}
      </View>

      {isAudio ? (
        <SeekBar
          qualityLabel={`SPEED ${speedText(player.speed)}`}
          onQuality={() => {
            const at = SPEEDS.findIndex((s) => Math.abs(s - player.speed) < 0.01);
            const next = SPEEDS[(at + 1) % SPEEDS.length];
            player.setAudioSpeed(next);
            flash(next === 1 ? 'Normal speed' : `Speed ${speedText(next)}`);
          }}
        />
      ) : (
        <SeekBar qualityLabel={qualityLabel} onQuality={() => openSheet({ kind: 'settings' })} />
      )}

      {isAudio ? (
        <View style={styles.controls}>
          <Pressable onPress={player.previous} style={styles.sideBtn} accessibilityLabel="Previous part">
            <Icon name="prev" size={22} color={colors.text2} />
          </Pressable>
          <Pressable onPress={() => skipBy(-15_000)} style={({ pressed }) => [styles.skipBtn, pressed && { backgroundColor: '#ffffff14' }]} accessibilityLabel="Back 15 seconds">
            <Icon name="back15" size={32} />
          </Pressable>
          <Pressable onPress={player.toggle} style={({ pressed }) => [styles.playBtn, pressed && { transform: [{ scale: 0.96 }] }]} accessibilityLabel={player.playWhenReady ? 'Pause' : 'Play'}>
            <View style={player.playWhenReady ? null : { marginLeft: 3 }}>
              <Icon name={player.playWhenReady ? 'pause' : 'play'} size={32} color={colors.bg} />
            </View>
          </Pressable>
          <Pressable onPress={() => skipBy(30_000)} style={({ pressed }) => [styles.skipBtn, pressed && { backgroundColor: '#ffffff14' }]} accessibilityLabel="Ahead 30 seconds">
            <Icon name="fwd30" size={32} />
          </Pressable>
          <Pressable onPress={player.next} style={styles.sideBtn} accessibilityLabel="Next part">
            <Icon name="next" size={22} color={colors.text2} />
          </Pressable>
        </View>
      ) : (
      <View style={styles.controls}>
        <Pressable onPress={() => { player.setShuffle(!player.shuffle); flash(player.shuffle ? 'Shuffle off' : 'Shuffle on'); }} style={styles.sideBtn} accessibilityLabel="Shuffle">
          <Icon name="shuffle" size={22} color={player.shuffle ? colors.accent : colors.text2} />
        </Pressable>
        <Pressable onPress={player.previous} style={({ pressed }) => [styles.skipBtn, pressed && { backgroundColor: '#ffffff14' }]} accessibilityLabel="Previous">
          <Icon name="prev" size={30} />
        </Pressable>
        <Pressable onPress={player.toggle} style={({ pressed }) => [styles.playBtn, pressed && { transform: [{ scale: 0.96 }] }]} accessibilityLabel={player.playWhenReady ? 'Pause' : 'Play'}>
          <View style={player.playWhenReady ? null : { marginLeft: 3 }}>
            <Icon name={player.playWhenReady ? 'pause' : 'play'} size={32} color={colors.bg} />
          </View>
        </Pressable>
        <Pressable onPress={player.next} style={({ pressed }) => [styles.skipBtn, pressed && { backgroundColor: '#ffffff14' }]} accessibilityLabel="Next">
          <Icon name="next" size={30} />
        </Pressable>
        <Pressable onPress={player.cycleRepeat} style={styles.sideBtn} accessibilityLabel={`Repeat ${player.repeat}`}>
          <Icon name="repeat" size={22} color={player.repeat === 'off' ? colors.text2 : colors.accent} />
          {player.repeat === 'one' ? <Text style={styles.repeatOne}>1</Text> : null}
        </Pressable>
      </View>
      )}

      {isAudio ? (
        <View style={styles.bottomRow}>
          <SleepButton />
          <Pressable onPress={() => openSheet({ kind: 'queue' })} style={[styles.modeBtn, styles.wideBtn]} accessibilityLabel="Parts">
            <Icon name="queue" size={22} color={colors.text2} />
            <Text style={styles.sleepText}>Parts</Text>
          </Pressable>
        </View>
      ) : (
      <View style={styles.bottomRow}>
        <Pressable
          onPress={() => setMode(mode === 'lyrics' ? 'art' : 'lyrics')}
          style={[styles.modeBtn, mode === 'lyrics' && { backgroundColor: colors.accentTintSoft }]}
          accessibilityLabel="Lyrics"
        >
          <Icon name="lyrics" size={22} color={mode === 'lyrics' ? colors.accent : colors.text2} />
        </Pressable>
        <Pressable
          onPress={() => setMode(mode === 'viz' ? 'art' : 'viz')}
          style={[styles.modeBtn, mode === 'viz' && { backgroundColor: colors.accentTintSoft }]}
          accessibilityLabel="Visualizer"
        >
          <Icon name="viz" size={22} color={mode === 'viz' ? colors.accent : colors.text2} />
        </Pressable>
        <Pressable onPress={() => void radio('track', track.id)} style={[styles.modeBtn, offline && { opacity: 0.35 }]} accessibilityLabel="Start track radio">
          <Icon name="radio" size={22} color={colors.text2} />
        </Pressable>
        <Pressable onPress={() => openSheet({ kind: 'queue' })} style={styles.modeBtn} accessibilityLabel="Queue">
          <Icon name="queue" size={22} color={colors.text2} />
        </Pressable>
      </View>
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, zIndex: 30, backgroundColor: colors.bg, overflow: 'hidden' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 52, paddingHorizontal: 12 },
  roundBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  fromKicker: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1, color: colors.text2 },
  fromName: { fontFamily: fonts.uiSemi, fontSize: 13, color: colors.text1 },
  stage: { flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 32 },
  noLyricsTitle: { fontFamily: fonts.display, fontSize: 24, color: colors.text1 },
  noLyricsText: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 21, color: colors.text2, textAlign: 'center', maxWidth: 240 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8, paddingLeft: 28, paddingRight: 24 },
  npTitle: { fontFamily: fonts.display, fontSize: 24, letterSpacing: -0.24, color: colors.text1 },
  npArtist: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2 },
  seekHit: { height: 20, justifyContent: 'center' },
  seekTrack: { height: 4, borderRadius: 2, backgroundColor: '#ffffff26' },
  seekFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2, backgroundColor: colors.accent },
  seekKnob: { position: 'absolute', top: -4, width: 12, height: 12, marginLeft: -6, borderRadius: 6, backgroundColor: colors.text1 },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  time: { fontFamily: fonts.mono, fontSize: 11, color: colors.text3 },
  qualChip: { paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: colors.line, borderRadius: 4 },
  qualText: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 0.6, color: colors.text2 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, paddingHorizontal: 20 },
  sideBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  skipBtn: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  playBtn: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.text1,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 10,
  },
  repeatOne: {
    position: 'absolute',
    top: 9,
    right: 8,
    fontFamily: fonts.monoMedium,
    fontSize: 9,
    lineHeight: 12,
    paddingHorizontal: 3,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: colors.accent,
    color: colors.onAccent,
  },
  bottomRow: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 14, paddingHorizontal: 24 },
  modeBtn: { width: 48, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  wideBtn: { width: 'auto', minWidth: 48, paddingHorizontal: 12, flexDirection: 'row', gap: 6 },
  sleepText: { fontFamily: fonts.mono, fontSize: 12, color: colors.text2 },
});
