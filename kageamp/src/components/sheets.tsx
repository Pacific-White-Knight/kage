import { IMusicPlaylist, IMusicTrack } from '@media-ninja/shared';
import Constants from 'expo-constants';
import { usePathname } from 'expo-router';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Art, Avatar, Eq, Soon, ToneBox, Toggle } from '@/components/ui';
import { albumFromServer, artistTracks, useLibrary, useTrackFacets } from '@/lib/data';
import { SORT_DIRS, SORTS, SortTab, useLibraryView } from '@/lib/library-view';
import { useDownloadButton } from '@/lib/downloads';
import { useRadio } from '@/lib/radio';
import { bytesText, clockText, plural } from '@/lib/format';
import { useLikes } from '@/lib/library';
import { useNav } from '@/lib/nav';
import { useEditablePlaylists, usePlaylistEdit } from '@/lib/playlists';
import { albumItems, trackItem, usePlayer } from '@/lib/player';
import { useApi, useSession } from '@/lib/session';
import { hueFor } from '@/lib/tone';
import { ActionTarget, Sheet, SOON, useUi } from '@/lib/ui';
import { AudioEngine, EngineQuality, IEngineTrack } from '@modules/audio-engine';
import { colors, fonts } from '@/theme';

// ---------- frame ----------

/** Backdrop + bottom panel with the grab handle. `height` is a fraction of the screen. */
const SheetFrame = ({ children, height, onClose }: { children: ReactNode; height?: `${number}%`; onClose: () => void }) => {
  const insets = useSafeAreaInsets();
  // Sit on top of the keyboard (New playlist's name field); edge-to-edge doesn't resize for it.
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const subs = [
      Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height)),
      Keyboard.addListener('keyboardDidHide', () => setKeyboard(0)),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, styles.backdrop]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View
        entering={SlideInDown.duration(280)}
        exiting={SlideOutDown.duration(200)}
        style={[
          styles.panel,
          height ? { height } : null,
          { paddingBottom: (height ? 0 : 16) + (keyboard ? 0 : insets.bottom), marginBottom: keyboard },
        ]}
      >
        <View style={styles.handleRow}><View style={styles.handle} /></View>
        {children}
      </Animated.View>
    </View>
  );
};

/** Renders whichever sheet is open (above Now Playing). */
export const Sheets = () => {
  const { sheet, closeSheet } = useUi();
  if (!sheet) return null;
  if (sheet.kind === 'queue') return <SheetFrame height="80%" onClose={closeSheet}><QueueSheet /></SheetFrame>;
  if (sheet.kind === 'settings') return <SheetFrame height="86%" onClose={closeSheet}><SettingsSheet /></SheetFrame>;
  if (sheet.kind === 'addTo') {
    return <SheetFrame onClose={closeSheet}><AddToPlaylistSheet trackIds={sheet.trackIds} label={sheet.label} /></SheetFrame>;
  }
  if (sheet.kind === 'newPlaylist') {
    return <SheetFrame onClose={closeSheet}><NewPlaylistSheet trackIds={sheet.trackIds} back={sheet.back} /></SheetFrame>;
  }
  if (sheet.kind === 'librarySort') return <SheetFrame onClose={closeSheet}><SortSheet tab={sheet.tab} /></SheetFrame>;
  if (sheet.kind === 'libraryRated') return <SheetFrame onClose={closeSheet}><RatedSheet downloadedOnly={sheet.downloadedOnly} /></SheetFrame>;
  return <SheetFrame onClose={closeSheet}><ActionSheet target={sheet.target} /></SheetFrame>;
};

// ---------- actions ----------

interface IAction {
  label: string;
  run: () => void | Promise<void>;
  muted?: boolean;
  soon?: boolean;
  danger?: boolean;
}

const ActionSheet = ({ target }: { target: ActionTarget }) => {
  const api = useApi();
  const player = usePlayer();
  const nav = useNav();
  const { liked, toggle } = useLikes();
  const { flash, closeSheet, openSheet } = useUi();
  const library = useLibrary();
  const radio = useRadio();
  const edit = usePlaylistEdit();
  const pathname = usePathname();
  /** Tracks resolved first (an album's), then the sheet with every playlist ticked or not. */
  const addToAction = (load: () => Promise<string[]>, label: (n: number) => string): IAction => ({
    label: 'Add to playlist…',
    run: async () => {
      if (!edit.guard()) { closeSheet(); return; }
      try {
        const trackIds = await load();
        if (trackIds.length) openSheet({ kind: 'addTo', trackIds, label: label(trackIds.length) });
        else closeSheet();
      } catch {
        closeSheet();
        flash('Couldn’t reach your server');
      }
    },
  });
  // Download / View download / Remove download for albums and playlists.
  const dlKind = target.kind === 'album' ? 'album' : 'playlist';
  const dlId = target.kind === 'album' ? target.album.id : target.kind === 'playlist' ? target.playlist.id : undefined;
  const dlTitle = target.kind === 'album' ? target.album.title : target.kind === 'playlist' ? target.playlist.name : '';
  const download = useDownloadButton(dlKind, dlId, dlTitle, target.kind === 'album' ? target.album.coverUrl : null);
  const downloadAction: IAction = { label: download.actionLabel, run: () => { closeSheet(); download.onPress(); } };

  const queueAction = (label: string, load: () => Promise<IMusicTrack[] | ReturnType<typeof albumItems>>, next: boolean): IAction => ({
    label,
    run: async () => {
      closeSheet();
      try {
        const loaded = await load();
        const items = loaded.map((t) => ('albumTitle' in t ? trackItem(t) : t));
        if (!items.length) return;
        await (next ? player.insertNext(items) : player.addToQueue(items));
        const what = target.kind === 'track' ? target.track.title : null;
        flash(next ? `${what ?? plural(items.length, 'track')} will play next` : `Added ${plural(items.length, 'track')} to queue`);
      } catch {
        flash('Couldn’t reach your server');
      }
    },
  });

  let header: { title: string; sub: string; art: ReactNode };
  let actions: IAction[];
  if (target.kind === 'track') {
    const t = target.track;
    const isLiked = liked.has(t.id);
    header = { title: t.title, sub: `${t.artistName} · ${t.albumTitle}`, art: <Art url={t.coverUrl} size={52} radius={6} title={t.albumTitle} seed={t.albumId} /> };
    actions = [
      queueAction('Play next', async () => [t], true),
      queueAction('Add to queue', async () => [t], false),
      addToAction(async () => [t.id], () => t.title),
      ...(target.inPlaylist && !target.fromNowPlaying ? [{
        label: 'Remove from this playlist',
        run: async () => {
          const list = target.inPlaylist as IMusicPlaylist;
          closeSheet();
          if (await edit.remove(list, [t.id])) flash(`Removed from ${list.name}`);
        },
      }] : []),
      { label: 'Start track radio', run: () => { closeSheet(); void radio('track', t.id); } },
      { label: isLiked ? 'Remove from Liked' : 'Like', run: () => { toggle(t); closeSheet(); } },
      { label: 'Go to album', run: () => nav.openAlbum(t.albumId) },
      ...(t.artistId ? [{ label: 'Go to artist', run: () => nav.openArtist(t.artistId) }] : []),
      ...(target.fromNowPlaying ? [{ label: 'Playback settings', run: () => openSheet({ kind: 'settings' }) }] : []),
    ];
  } else if (target.kind === 'album') {
    const a = target.album;
    header = { title: a.title, sub: [a.artistName, a.year].filter(Boolean).join(' · '), art: <Art url={a.coverUrl} size={52} radius={6} title={a.title} seed={a.id} /> };
    const load = async () => {
      const local = library.ready ? await AudioEngine.libAlbum(a.id) as Parameters<typeof albumItems>[0] | null : null;
      return albumItems(local ?? albumFromServer(await api.album(a.id)));
    };
    actions = [
      queueAction('Play next', load, true),
      queueAction('Add to queue', load, false),
      addToAction(async () => (await load()).map((item) => item.id), (n) => `${a.title} · ${plural(n, 'track')}`),
      downloadAction,
      ...(a.artistId ? [{ label: 'Go to artist', run: () => nav.openArtist(a.artistId as string) }] : []),
    ];
  } else if (target.kind === 'artist') {
    const ar = target.artist;
    header = { title: ar.name, sub: ar.genre || 'Artist', art: <Avatar name={ar.name} id={ar.id} size={52} url={ar.imageUrl} /> };
    actions = [
      { label: 'Start artist radio', run: () => { closeSheet(); void radio('artist', ar.id); } },
      queueAction('Add all to queue', () => artistTracks(api, ar.id, library.ready, library.offline), false),
    ];
  } else {
    const p = target.playlist;
    header = {
      title: p.name,
      sub: plural(p.trackCount, 'track'),
      art: <ToneBox hue={p.kind === 'liked' ? 80 : hueFor(p.id)} l={p.kind === 'liked' ? 0.62 : 0.36} c={p.kind === 'liked' ? 0.12 : 0.08} style={{ width: 52, height: 52, borderRadius: 6 }} />,
    };
    const load = async () => {
      const local = library.ready ? await AudioEngine.libPlaylist(p.id) as { tracks: IMusicTrack[] } | null : null;
      return (local ?? await api.playlist(p.id)).tracks;
    };
    actions = [
      queueAction('Play next', load, true),
      queueAction('Add to queue', load, false),
      ...(p.trackCount ? [downloadAction] : []),
      ...(p.kind === 'user' ? [{
        label: 'Delete playlist',
        danger: true,
        run: async () => {
          closeSheet();
          // Its tracks before it's gone, so Undo can put it back.
          const ids = p.trackIds ?? (await edit.remove(p, []))?.trackIds ?? [];
          if (!(await edit.destroy(p))) return;
          if (pathname === `/playlist/${p.id}`) nav.back();
          flash(`Deleted ${p.name}`, { label: 'Undo', run: () => { void edit.create(p.name, ids); } });
        },
      }] : []),
    ];
  }

  return (
    <View>
      <View style={styles.actHeader}>
        {header.art}
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={styles.actTitle} numberOfLines={1}>{header.title}</Text>
          <Text style={styles.actSub} numberOfLines={1}>{header.sub}</Text>
        </View>
      </View>
      <View style={{ paddingHorizontal: 8, paddingVertical: 6 }}>
        {actions.map((action) => (
          <Pressable
            key={action.label}
            onPress={() => { void action.run(); }}
            style={({ pressed }) => [styles.actRow, pressed && { backgroundColor: colors.surface2 }]}
          >
            <Text style={[styles.actLabel, action.soon && { color: colors.text3 }, action.danger && { color: colors.danger }]}>{action.label}</Text>
            {action.soon ? <Soon /> : null}
          </Pressable>
        ))}
        <Pressable onPress={closeSheet} style={({ pressed }) => [styles.actRow, pressed && { backgroundColor: colors.surface2 }]}>
          <Text style={[styles.actLabel, { color: colors.text3 }]}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
};

// ---------- library sort / rating filter ----------

/** "Sort tracks": the options, the current one gold with its direction; tap it again to reverse. */
const SortSheet = ({ tab }: { tab: SortTab }) => {
  const { closeSheet } = useUi();
  const { sorts, pickSort } = useLibraryView();
  const [key, dir] = sorts[tab];
  return (
    <View style={{ maxHeight: 620 }}>
      <View style={styles.addHeader}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.sheetTitle}>Sort {tab}</Text>
          <Text style={styles.actSub}>Tap again to reverse</Text>
        </View>
        <Pressable onPress={closeSheet} hitSlop={8}><Text style={styles.done}>Done</Text></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 6 }}>
        {SORTS[tab].map(([option, label]) => {
          const on = option === key;
          return (
            <Pressable
              key={option}
              onPress={() => pickSort(tab, option)}
              style={({ pressed }) => [styles.choiceRow, pressed && { backgroundColor: colors.surface2 }]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
            >
              <Text style={[styles.choiceLabel, on && { color: colors.accent }]}>{label}</Text>
              {on ? (
                <>
                  <Text style={styles.choiceDir}>{SORT_DIRS[option][dir === 1 ? 0 : 1]}</Text>
                  <View style={{ transform: [{ rotate: dir === 1 ? '0deg' : '180deg' }] }}>
                    <Icon name="arrowUp" size={18} color={colors.accent} />
                  </View>
                </>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
};

/** "Rating": checkboxes for 5 stars down to No rating, each with its track count, plus Clear. */
const RatedSheet = ({ downloadedOnly }: { downloadedOnly: boolean }) => {
  const { closeSheet } = useUi();
  const { filters, setFilters } = useLibraryView();
  const facets = useTrackFacets(downloadedOnly, filters, true);
  const toggle = (stars: number) => setFilters({
    ratings: filters.ratings.includes(stars) ? filters.ratings.filter((n) => n !== stars) : [...filters.ratings, stars],
  });
  return (
    <View style={{ maxHeight: 620 }}>
      <View style={styles.addHeader}>
        <Text style={[styles.sheetTitle, { flex: 1 }]}>Rating</Text>
        {filters.ratings.length ? (
          <Pressable onPress={() => setFilters({ ratings: [] })} hitSlop={8}><Text style={styles.cancel}>Clear</Text></Pressable>
        ) : null}
        <Pressable onPress={closeSheet} hitSlop={8}><Text style={styles.done}>Done</Text></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 6 }}>
        {[5, 4, 3, 2, 1, 0].map((stars) => {
          const on = filters.ratings.includes(stars);
          const count = facets.data?.ratings[String(stars)] ?? 0;
          return (
            <Pressable
              key={stars}
              onPress={() => toggle(stars)}
              style={({ pressed }) => [styles.choiceRow, pressed && { backgroundColor: colors.surface2 }]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
            >
              <View style={[styles.checkBox, on && { borderColor: colors.accent, backgroundColor: colors.accent }]}>
                {on ? <Icon name="check" size={13} color={colors.onAccent} /> : null}
              </View>
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={styles.choiceLabel}>{stars ? `${stars} ${stars === 1 ? 'star' : 'stars'}` : 'No rating'}</Text>
                {stars ? (
                  <Text style={styles.stars}>
                    <Text style={{ color: colors.accent }}>{'★'.repeat(stars)}</Text>
                    <Text style={{ color: colors.muted }}>{'★'.repeat(5 - stars)}</Text>
                  </Text>
                ) : null}
              </View>
              <Text style={styles.monoSmall}>{count}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
};

// ---------- playlists ----------

const AddToPlaylistSheet = ({ trackIds, label }: { trackIds: string[]; label: string }) => {
  const { closeSheet, openSheet, flash } = useUi();
  const edit = usePlaylistEdit();
  const { data, isLoading, error } = useEditablePlaylists();
  const [busy, setBusy] = useState<string | null>(null);
  const lists = (data ?? []).filter((p) => p.kind === 'user');

  // Tap a ticked playlist to take the tracks out again; an unticked one to add them.
  const pick = async (list: IMusicPlaylist) => {
    if (busy) return;
    const have = new Set(list.trackIds ?? []);
    const all = trackIds.every((id) => have.has(id));
    setBusy(list.id);
    try {
      if (all) {
        if (await edit.remove(list, trackIds)) flash(`Removed from ${list.name}`);
      } else {
        const done = await edit.add(list, trackIds);
        if (done) flash(trackIds.length === 1 ? `Added to ${list.name}` : `Added ${plural(done.added, 'track')} to ${list.name}`);
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ maxHeight: 620 }}>
      <View style={styles.addHeader}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.sheetTitle}>Add to playlist</Text>
          <Text style={styles.actSub} numberOfLines={1}>{label}</Text>
        </View>
        <Pressable onPress={closeSheet} hitSlop={8}><Text style={styles.done}>Done</Text></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 6 }}>
        <Pressable
          onPress={() => openSheet({ kind: 'newPlaylist', trackIds, back: { kind: 'addTo', trackIds, label } })}
          style={({ pressed }) => [styles.plRow, pressed && { backgroundColor: colors.surface2 }]}
        >
          <View style={styles.newArt}><Icon name="plus" size={22} color={colors.accent} /></View>
          <Text style={styles.plName}>New playlist</Text>
        </Pressable>
        {isLoading ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : null}
        {error ? <Text style={styles.emptyNote}>Couldn’t load your playlists.</Text> : null}
        {lists.map((list) => {
          const have = new Set(list.trackIds ?? []);
          const checked = trackIds.every((id) => have.has(id));
          return (
            <Pressable
              key={list.id}
              onPress={() => void pick(list)}
              style={({ pressed }) => [styles.plRow, pressed && { backgroundColor: colors.surface2 }]}
            >
              <ToneBox hue={hueFor(list.id)} style={styles.plArt} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.plName} numberOfLines={1}>{list.name}</Text>
                <Text style={styles.actSub}>{plural(list.trackCount, 'track')}</Text>
              </View>
              {busy === list.id ? (
                <ActivityIndicator size="small" color={colors.accent} style={{ width: 24 }} />
              ) : (
                <View style={[styles.tick, checked && { borderColor: colors.accent, backgroundColor: colors.accent }]}>
                  {checked ? <Icon name="check" size={14} color={colors.onAccent} /> : null}
                </View>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
};

const NewPlaylistSheet = ({ trackIds, back }: { trackIds?: string[]; back?: Sheet }) => {
  const { closeSheet, openSheet, flash } = useUi();
  const nav = useNav();
  const edit = usePlaylistEdit();
  const [name, setName] = useState('');
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const trimmed = name.trim();
  const count = trackIds?.length ?? 0;

  const create = async () => {
    // Never a silently dead button: say what's missing.
    if (!trimmed) { setMissing(true); return; }
    if (saving) return;
    setSaving(true);
    const list = await edit.create(trimmed, trackIds);
    setSaving(false);
    if (!list) return;
    Keyboard.dismiss();
    if (count) {
      closeSheet();
      flash(`Created ${list.name} · added ${plural(list.trackCount, 'track')}`);
    } else {
      nav.openPlaylist(list.id);
      flash(`Created ${list.name}`);
    }
  };

  return (
    <View>
      <View style={styles.newHeader}>
        <Text style={[styles.sheetTitle, { flex: 1 }]}>New playlist</Text>
        <Pressable onPress={() => (back ? openSheet(back) : closeSheet())} hitSlop={8}>
          <Text style={styles.cancel}>Cancel</Text>
        </Pressable>
      </View>
      <View style={{ gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 }}>
        <TextInput
          value={name}
          onChangeText={(text) => { setName(text); if (text.trim()) setMissing(false); }}
          onSubmitEditing={() => void create()}
          autoFocus
          placeholder="Playlist name"
          placeholderTextColor={colors.text3}
          returnKeyType="done"
          submitBehavior="submit"
          maxLength={80}
          style={[styles.nameInput, missing && { borderColor: colors.danger }]}
        />
        {missing ? (
          <Text style={[styles.settingSub, { color: colors.danger }]}>Give your playlist a name.</Text>
        ) : count ? (
          <Text style={styles.settingSub}>{count === 1 ? 'The track will be added to it' : `${count} tracks will be added to it`}</Text>
        ) : null}
        <Pressable
          onPress={() => void create()}
          style={[styles.createButton, trimmed ? { backgroundColor: colors.accent } : null]}
          accessibilityRole="button"
        >
          {saving ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <Text style={[styles.createText, trimmed ? { color: colors.onAccent } : null]}>Create</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
};

// ---------- queue ----------

const QueueSheet = () => {
  const player = usePlayer();
  const { flash } = useUi();
  const [queue, setQueue] = useState<IEngineTrack[]>([]);

  const load = useCallback(() => { AudioEngine.getQueue().then(setQueue).catch(() => {}); }, []);
  useEffect(() => {
    load();
    const subs = [AudioEngine.addListener('onQueue', load), AudioEngine.addListener('onTrack', load)];
    return () => subs.forEach((sub) => sub.remove());
  }, [load]);

  // "Keep playing similar music" lives in the engine (it works in the car too).
  const [autoplay, setAutoplayState] = useState(true);
  useEffect(() => {
    AudioEngine.getAudioSettings().then((s) => setAutoplayState(s.autoplay)).catch(() => {});
  }, []);
  const toggleAutoplay = () => {
    const on = !autoplay;
    setAutoplayState(on);
    void AudioEngine.setAutoplay(on).catch(() => {});
  };

  const current = queue[player.index] ?? player.track;
  const upNext = queue.slice(player.index + 1);
  const from = player.source?.name;

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.queueHeader}>
        <Text style={styles.sheetTitle}>Queue</Text>
        <Text style={styles.monoSmall}>{upNext.length} up next</Text>
        {upNext.length ? (
          <Pressable onPress={() => { player.clearUpcoming(); flash('Queue cleared'); }} style={{ marginLeft: 'auto' }} hitSlop={8}>
            <Text style={styles.link}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 32 }}>
        <Text style={styles.groupLabel}>NOW PLAYING</Text>
        {current ? (
          <View style={[styles.qRow, { backgroundColor: '#ffffff0d', paddingRight: 12 }]}>
            <Art url={current.coverPath} size={44} radius={4} title={current.album || ''} seed={current.albumId || undefined}>
              <View style={styles.eqCenter}><Eq size={14} playing={player.isPlaying} /></View>
            </Art>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={[styles.qTitle, { color: colors.accent }]} numberOfLines={1}>{current.title}</Text>
              <Text style={styles.qSub} numberOfLines={1}>{current.artist}</Text>
            </View>
            <Text style={styles.monoSmall}>{clockText(current.durationMs)}</Text>
          </View>
        ) : null}
        {upNext.length ? (
          <Text style={[styles.groupLabel, { paddingTop: 18 }]} numberOfLines={1}>UP NEXT{from ? ` · FROM ${from.toUpperCase()}` : ''}</Text>
        ) : null}
        {upNext.map((item, i) => {
          const index = player.index + 1 + i;
          return (
            <Pressable
              key={`${item.id}-${index}`}
              onPress={() => player.skipToIndex(index)}
              style={({ pressed }) => [styles.qRow, pressed && { backgroundColor: '#ffffff0d' }]}
            >
              <Art url={item.coverPath} size={44} radius={4} title={item.album || ''} seed={item.albumId || undefined} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={[styles.qTitle, { fontFamily: fonts.ui }]} numberOfLines={1}>{item.title}</Text>
                <Text style={[styles.qSub, { color: colors.text3 }]} numberOfLines={1}>{item.artist}</Text>
              </View>
              <Pressable onPress={() => player.removeAt(index)} style={styles.qIcon} hitSlop={4} accessibilityLabel="Remove">
                <Icon name="close" size={16} color={colors.text3} />
              </Pressable>
              <Pressable onPress={() => flash(SOON.reorder)} style={[styles.qIcon, { width: 36 }]} accessibilityLabel="Drag to reorder">
                <Icon name="drag" size={18} color={colors.text3} />
              </Pressable>
            </Pressable>
          );
        })}
        {!upNext.length ? <Text style={styles.emptyNote}>Nothing else queued.</Text> : null}
        <View style={styles.autoplay}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.settingLabel}>Keep playing similar music</Text>
            <Text style={styles.settingSub}>Sonic radio picks up when the queue runs out.</Text>
          </View>
          <Toggle on={autoplay} onPress={toggleAutoplay} />
        </View>
      </ScrollView>
    </View>
  );
};

// ---------- playback settings ----------

const QUALITIES: { key: EngineQuality; label: string; sub: string }[] = [
  { key: 'original', label: 'Original', sub: 'The file as it is · direct' },
  { key: '320', label: 'High', sub: 'MP3 320 kbps · converted' },
  { key: 'aac128', label: 'Data saver', sub: 'AAC 128 kbps · converted' },
];

/** The design's presets (dB per band: 60, 150, 400, 1K, 2.4K, 15K). */
const PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0],
  'Bass boost': [7, 5, 1, 0, 0, 0],
  Vocal: [-2, 0, 3, 5, 2, 0],
  Treble: [0, 0, 0, 1, 4, 7],
  'Late night': [3, 2, 0, -1, -3, -4],
};
const BANDS = ['60', '150', '400', '1K', '2.4K', '15K'];
const EQ_MAX = 12;
const BAND_HEIGHT = 112;

/** One EQ band: tap or drag up/down to set −12…+12 dB (gold fill from the 0 line). */
const EqBand = ({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) => {
  const at = (y: number) => Math.max(-EQ_MAX, Math.min(EQ_MAX, Math.round((0.5 - y / BAND_HEIGHT) * EQ_MAX * 2)));
  const knob = 50 - (value / EQ_MAX) * 50;
  return (
    <View style={styles.band}>
      <Text style={styles.monoTiny}>{value > 0 ? `+${value}` : value}</Text>
      <View
        style={styles.bandTrack}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => onChange(at(e.nativeEvent.locationY))}
        onResponderMove={(e) => onChange(at(e.nativeEvent.locationY))}
        accessibilityLabel={`${label} hertz, ${value} decibels`}
      >
        <View pointerEvents="none" style={styles.bandRail} />
        <View pointerEvents="none" style={styles.bandMid} />
        <View
          pointerEvents="none"
          style={[styles.bandFill, { top: `${value >= 0 ? knob : 50}%`, height: `${(Math.abs(value) / EQ_MAX) * 50}%` }]}
        />
        <View pointerEvents="none" style={[styles.bandKnob, { top: `${knob}%` }]} />
      </View>
      <Text style={[styles.monoTiny, { color: colors.text3 }]}>{label}</Text>
    </View>
  );
};

const SettingRow = ({ label, sub, right, soon }: { label: string; sub?: string; right: ReactNode; soon?: boolean }) => (
  <View style={styles.settingRow}>
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={styles.settingLabel}>{label}</Text>
        {soon ? <Soon /> : null}
      </View>
      {sub ? <Text style={styles.settingSub}>{sub}</Text> : null}
    </View>
    {right}
  </View>
);

export const SettingsSheet = () => {
  const { closeSheet, flash } = useUi();
  const { state, signOut } = useSession();
  const { forced, setForced, wifiOnly, setWifiOnly, storage } = useLibrary();
  const [quality, setQuality] = useState<EngineQuality>('original');
  const [leveling, setLevelingState] = useState(true);
  const [eqOn, setEqOn] = useState(false);
  const [gains, setGains] = useState<number[]>(PRESETS.Flat);
  const [preset, setPreset] = useState('Flat');

  useEffect(() => {
    AudioEngine.getQuality().then(setQuality).catch(() => {});
    AudioEngine.getAudioSettings().then((a) => {
      setLevelingState(a.leveling);
      setEqOn(a.eqOn);
      setGains(a.eqGains.length === 6 ? a.eqGains.map((g) => Math.round(g)) : PRESETS.Flat);
      setPreset(a.eqPreset);
    }).catch(() => {});
  }, []);

  const saveEq = (on: boolean, next: number[], name: string) => {
    setEqOn(on);
    setGains(next);
    setPreset(name);
    void AudioEngine.setEq(on, next, name).catch(() => {});
  };

  const setBand = (i: number, value: number) => {
    if (gains[i] === value && eqOn) return;
    const next = gains.map((g, j) => (j === i ? value : g));
    saveEq(true, next, 'Custom');
  };

  const pickQuality = (next: EngineQuality) => {
    setQuality(next);
    void AudioEngine.setQuality(next).catch(() => {});
    flash('Applies from the next track');
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.settingsHeader}>
        <Text style={styles.sheetTitle}>Playback</Text>
        <Pressable onPress={closeSheet} style={{ marginLeft: 'auto', padding: 10 }} hitSlop={6}>
          <Text style={[styles.link, { fontFamily: fonts.uiSemi, fontSize: 15 }]}>Done</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 }}>
        <Text style={styles.settingsGroup}>TRANSITIONS</Text>
        <Pressable onPress={() => flash(SOON.crossfade)} style={[styles.settingBlock, { opacity: 0.5 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={styles.settingLabel}>Crossfade</Text>
            <Soon />
            <Text style={[styles.monoSmall, { marginLeft: 'auto', color: colors.accent }]}>Off</Text>
          </View>
          <View style={styles.sliderTrack}><View style={[styles.sliderKnob, { left: -9 }]} /></View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={styles.monoTiny}>OFF</Text>
            <Text style={styles.monoTiny}>12 S</Text>
          </View>
        </Pressable>
        <SettingRow label="Gapless playback" sub="Always on: albums flow without breaks" right={<Toggle on disabled />} />
        <SettingRow
          label="Loudness leveling"
          sub="Even out volume between tracks"
          right={(
            <Toggle
              on={leveling}
              onPress={() => {
                setLevelingState(!leveling);
                void AudioEngine.setLeveling(!leveling).catch(() => {});
              }}
            />
          )}
        />

        <View style={styles.eqHeader}>
          <Text style={[styles.settingsGroup, { paddingTop: 0, paddingBottom: 0 }]}>EQUALIZER</Text>
          <View style={{ marginLeft: 'auto' }}><Toggle on={eqOn} onPress={() => saveEq(!eqOn, gains, preset)} /></View>
        </View>
        <View style={[styles.eqBlock, { opacity: eqOn ? 1 : 0.35 }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {[...Object.keys(PRESETS), ...(preset === 'Custom' ? ['Custom'] : [])].map((name) => {
              const active = preset === name;
              return (
                <Pressable
                  key={name}
                  onPress={() => { if (name !== 'Custom') saveEq(true, PRESETS[name], name); }}
                  style={[styles.preset, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}
                >
                  <Text style={[styles.presetText, active && { color: colors.onAccent }]}>{name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.bands}>
            {BANDS.map((band, i) => <EqBand key={band} label={band} value={gains[i] ?? 0} onChange={(v) => setBand(i, v)} />)}
          </View>
        </View>

        <Text style={styles.settingsGroup}>STREAMING QUALITY</Text>
        {QUALITIES.map((option) => {
          const on = quality === option.key;
          return (
            <Pressable key={option.key} onPress={() => pickQuality(option.key)} style={styles.settingRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.settingLabel, { color: on ? colors.text1 : colors.text2 }]}>{option.label}</Text>
                <Text style={[styles.monoTiny, { fontSize: 11, color: colors.text3 }]}>{option.sub}</Text>
              </View>
              <View style={[styles.radio, { borderColor: on ? colors.accent : colors.line2 }]}>
                {on ? <View style={styles.radioDot} /> : null}
              </View>
            </Pressable>
          );
        })}

        <Text style={styles.settingsGroup}>DOWNLOADS</Text>
        <SettingRow
          label="Offline mode"
          sub="Only play downloaded music, even when connected"
          right={<Toggle on={forced} onPress={() => { setForced(!forced); flash(forced ? 'Back online' : 'Offline mode is on'); }} />}
        />
        <SettingRow label="Download over Wi-Fi only" sub="Saves original files" right={<Toggle on={wifiOnly} onPress={() => setWifiOnly(!wifiOnly)} />} />
        <View style={{ gap: 8, paddingVertical: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={styles.settingLabel}>On this device</Text>
            <Text style={[styles.monoSmall, { marginLeft: 'auto', color: colors.text2 }]}>
              {bytesText(storage?.usedBytes ?? 0)}{storage ? ` of ${bytesText(storage.usedBytes + storage.freeBytes)}` : ''}
            </Text>
          </View>
          <View style={styles.storageTrack}>
            <View style={[styles.storageFill, { width: `${storage && storage.freeBytes ? Math.max(1, (storage.usedBytes / (storage.usedBytes + storage.freeBytes)) * 100) : 1}%` }]} />
          </View>
        </View>

        <Text style={styles.settingsGroup}>ACCOUNT</Text>
        {state.status === 'signedIn' ? (
          <>
            <SettingRow label="Server" sub={state.serverUrl.replace(/^https?:\/\//, '')} right={null} />
            <SettingRow label="Signed in as" sub={state.user.username} right={null} />
          </>
        ) : null}
        <SettingRow label="KageAmp" sub={`Version ${Constants.expoConfig?.version ?? '?'}`} right={null} />
        <Pressable onPress={() => { closeSheet(); void signOut(); }} style={styles.signOut}>
          <Text style={[styles.settingLabel, { color: colors.danger }]}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  backdrop: { backgroundColor: '#000000a6', zIndex: 40 },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 41,
    backgroundColor: colors.surface1,
    borderTopWidth: 1,
    borderColor: colors.line,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  handleRow: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.line },
  actHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  actTitle: { fontFamily: fonts.uiSemi, fontSize: 16, color: colors.text1 },
  actSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  actRow: { height: 52, paddingHorizontal: 12, borderRadius: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  actLabel: { fontFamily: fonts.ui, fontSize: 16, color: colors.text1 },
  addHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 4,
    paddingBottom: 12,
    paddingLeft: 20,
    paddingRight: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  newHeader: { flexDirection: 'row', alignItems: 'center', paddingTop: 4, paddingBottom: 4, paddingLeft: 20, paddingRight: 12 },
  done: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.accent, paddingVertical: 10, paddingHorizontal: 8 },
  cancel: { fontFamily: fonts.ui, fontSize: 15, color: colors.text2, paddingVertical: 10, paddingHorizontal: 8 },
  plRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingHorizontal: 12, borderRadius: 8 },
  plArt: { width: 48, height: 48, borderRadius: 6, borderWidth: 1, borderColor: colors.outline },
  plName: { fontFamily: fonts.uiMedium, fontSize: 16, color: colors.text1 },
  newArt: {
    width: 48,
    height: 48,
    borderRadius: 6,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingHorizontal: 12, borderRadius: 8 },
  choiceLabel: { flex: 1, fontFamily: fonts.uiMedium, fontSize: 16, color: colors.text1 },
  choiceDir: { fontFamily: fonts.mono, fontSize: 11, color: colors.text2 },
  checkBox: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  stars: { fontSize: 12, letterSpacing: 1 },
  tick: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  nameInput: {
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.line,
    color: colors.text1,
    fontFamily: fonts.ui,
    fontSize: 17,
  },
  createButton: { height: 48, borderRadius: 8, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  createText: { fontFamily: fonts.uiSemi, fontSize: 15, color: colors.muted },
  sheetTitle: { fontFamily: fonts.display, fontSize: 22, color: colors.text1 },
  queueHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  link: { fontFamily: fonts.ui, fontSize: 14, color: colors.accent, paddingVertical: 8 },
  monoSmall: { fontFamily: fonts.mono, fontSize: 12, color: colors.text3 },
  monoTiny: { fontFamily: fonts.mono, fontSize: 10, color: colors.text2 },
  groupLabel: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1, color: colors.text3, paddingHorizontal: 12, paddingVertical: 8 },
  qRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6, paddingLeft: 12, borderRadius: 8 },
  qTitle: { fontFamily: fonts.uiMedium, fontSize: 15, color: colors.text1 },
  qSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text2 },
  qIcon: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  eqCenter: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0B0B0D66' },
  emptyNote: { fontFamily: fonts.ui, fontSize: 14, color: colors.text3, textAlign: 'center', paddingVertical: 24, paddingHorizontal: 16 },
  autoplay: {
    marginTop: 16,
    marginHorizontal: 4,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 12,
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  settingsGroup: { fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1, color: colors.text3, paddingTop: 22, paddingBottom: 6 },
  settingBlock: { gap: 12, paddingBottom: 14, paddingTop: 8, borderBottomWidth: 1, borderBottomColor: colors.surface2 },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, borderBottomWidth: 1, borderBottomColor: colors.surface2 },
  settingLabel: { fontFamily: fonts.ui, fontSize: 15, color: colors.text1 },
  settingSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.text3 },
  sliderTrack: { height: 4, borderRadius: 2, backgroundColor: colors.line, marginVertical: 10 },
  sliderKnob: { position: 'absolute', top: -7, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.text1 },
  eqHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 22, paddingBottom: 10 },
  eqBlock: { gap: 16, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: colors.surface2 },
  preset: { height: 32, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.line, justifyContent: 'center' },
  presetText: { fontFamily: fonts.uiMedium, fontSize: 13, color: colors.text1 },
  bands: { flexDirection: 'row', justifyContent: 'space-between' },
  band: { flex: 1, alignItems: 'center', gap: 8 },
  bandTrack: { width: 36, height: BAND_HEIGHT, alignItems: 'center' },
  bandRail: { position: 'absolute', top: 0, bottom: 0, width: 4, borderRadius: 2, backgroundColor: colors.surface3 },
  bandMid: { position: 'absolute', left: 6, right: 6, top: '50%', height: 1, backgroundColor: colors.line2 },
  bandKnob: { position: 'absolute', marginTop: -8, width: 16, height: 16, borderRadius: 8, backgroundColor: colors.text1 },
  bandFill: { position: 'absolute', width: 4, borderRadius: 2, backgroundColor: colors.accent },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  storageTrack: { height: 6, borderRadius: 3, backgroundColor: colors.surface3, overflow: 'hidden' },
  storageFill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  signOut: { minHeight: 56, justifyContent: 'center' },
});
