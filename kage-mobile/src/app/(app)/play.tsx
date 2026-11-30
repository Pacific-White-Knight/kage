import type { IAudioTrack, IEpisode, IMovieCard, ISeriesCard } from '@media-ninja/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { NavigationBar } from 'expo-navigation-bar';
import { router, useLocalSearchParams } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, GestureResponderEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SavedMark } from '@/components/icons';
import { ListSheet, SheetRow } from '@/components/ListSheet';
import { useToast, useToastsAtTop } from '@/components/Toast';
import { useOffline } from '@/lib/connectivity';
import { deviceCodecFailed, deviceVideoCaps } from '@/lib/device-video';
import { useDownloads } from '@/lib/downloads';
import { downloadedTitles, movieLocalFile, similarAmong } from '@/lib/offline-library';
import { storedMovie, storedPlayback, storedShow, useOfflineIndex } from '@/lib/offline-store';
import { progressSave, watchedSave } from '@/lib/pending-sync';
import { useApi } from '@/lib/session';
import {
  codecLabel, episodeMinutes, hdrLabel, mimeCodec, qualityFromHeight, qualityMeta, runtimeLabel, serverTrackLabel, serverTrackSub,
  timeLabel, trackLabel, trackSub,
} from '@/player/format';
import {
  Back10Icon, BackIcon, EpisodesIcon, Fwd30Icon, LockIcon, PauseIcon, PlayIcon, SettingsIcon, SkipIcon, TracksIcon,
} from '@/player/icons';
import { Art, CircleBtn, FadeIn, NinjaEqLoader, P, Ripple, SkipPill } from '@/player/parts';
import { IPostPlayRow, PostPlayScreen } from '@/player/PostPlayScreen';
import { ScrubBar } from '@/player/ScrubBar';
import { IVideoSurfaceHandle, IVideoTrack } from '@/player/types';
import { VideoSurface } from '@/player/VideoSurface';
import { fonts } from '@/theme';

/**
 * The tablet design's player (KageMobile.dc.html): top bar, centre transport, seek track, sheets,
 * lock, double-tap skips; the desktop's post-play screen at the end. Direct play when the device
 * decodes the video: it streams the original file, or plays the downloaded copy ("On this tablet").
 * Otherwise (or for a lower quality) the server converts it to HLS from the current spot; that
 * stream starts at `info.startSeconds`, so its clock is offset, and a seek outside what's converted
 * starts a new conversion there. Offline it uses the playback info saved with the download and
 * queues resume points until the server is back.
 */
type Sheet = 'tracks' | 'settings' | 'episodes' | null;
type Side = 'L' | 'R' | 'C';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const AP_EP_KEY = 'mn-autoplay-episode';
const AP_SUGGEST_KEY = 'mn-autoplay-suggestions';
const COUNT_S = 10;
const CREDITS_FALLBACK = 25;
/** Skip intro lands this far past the intro's end, so it's clearly over (about 6 frames). */
const SKIP_PAST_END = 0.25;
const SKIP_HIDE_BEFORE_END = 0.5;
const SAVE_EVERY = 10;
const HIDE_MS = 4000;
const DOUBLE_TAP_MS = 350;
const RIPPLE_MS = 700;
/** Leaving after this much of the title marks it watched. */
const WATCHED_AT = 0.9;
const NOT_HERE = 'Not on this tablet · needs a connection to your server';
/** Decoder failures: the device claimed the codec but couldn't play it. */
const DECODER_ERRORS = new Set([
  'ERROR_CODE_DECODER_INIT_FAILED', 'ERROR_CODE_DECODER_QUERY_FAILED', 'ERROR_CODE_DECODING_FAILED',
  'ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES', 'ERROR_CODE_DECODING_FORMAT_UNSUPPORTED',
]);
/** Direct play with sound but no picture this long after it starts: the server converts it instead. */
const NO_PICTURE_MS = 4000;
/** A converted stream that broke (session reaped while paused, server restarted) restarts at most this often. */
const HLS_RETRY_MS = 15_000;

/** What the server is asked for: where to start, at which quality, with which audio (for a conversion). */
interface IPlayRequest {
  start: number;
  quality: string;
  /** True until the viewer picks a quality in the player: Original is then capped by Settings → Playback. */
  capped: boolean;
  audioIndex: number;
  /** Bumped on every restart, so asking again from the same spot is a new request. */
  attempt: number;
}

const episodeFileId = (episode?: IEpisode | null) => episode?.files[0]?.id || '';

/** A new file is a new player (state starts over), like the desktop's route change. */
export default function PlayRoute() {
  const params = useLocalSearchParams<{ fileId: string; start?: string }>();
  return <PlayerScreen key={params.fileId} fileId={params.fileId} start={Number(params.start) || 0} />;
}

const PlayerScreen = ({ fileId, start }: { fileId: string; start: number }) => {
  const api = useApi();
  const toast = useToast();
  useToastsAtTop();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const surface = useRef<IVideoSurfaceHandle>(null);

  const offline = useOffline();
  const index = useOfflineIndex();
  const { items, settings, removeNow } = useDownloads();
  const local = Boolean(items[fileId]?.done);
  const here = (id: string | null | undefined) => Boolean(id && items[id]?.done);

  const [req, setReq] = useState<IPlayRequest>({ start, quality: 'original', capped: true, audioIndex: 0, attempt: 0 });
  const streamMax = settings.streamMax;
  const { data: fetchedInfo, error: loadError, isPlaceholderData: switching } = useQuery({
    queryKey: ['playback', fileId, req, streamMax],
    queryFn: async () => api.videoPlayback(fileId, {
      startSeconds: req.start,
      caps: (await deviceVideoCaps()) ?? undefined,
      quality: req.quality,
      maxQuality: req.capped && streamMax !== 'original' ? streamMax : undefined,
      audioIndex: req.audioIndex,
    }),
    // While a new quality / spot loads, the screen keeps the last answer (the picture stops).
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
    // A refetch would start a new conversion back at req.start.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Offline (or when the server fails): the info saved with the download.
  const storedInfo = storedPlayback(index, fileId);
  const info = offline ? storedInfo : fetchedInfo ?? (loadError ? storedInfo : undefined);
  const { data: fetchedSeries } = useQuery({
    queryKey: ['show', info?.seriesId],
    queryFn: () => api.show(info!.seriesId!),
    enabled: Boolean(info?.seriesId),
  });
  const series = (offline && info?.seriesId ? storedShow(index, info.seriesId) : null) ?? fetchedSeries;

  const [paused, setPaused] = useState(false);
  const [started, setStarted] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [current, setCurrent] = useState(start);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [ctl, setCtl] = useState(true);
  const [locked, setLocked] = useState(false);
  /** Bumped on every interaction: restarts the 4 s auto-hide. */
  const [nudge, setNudge] = useState(0);
  const [rip, setRip] = useState<{ side: 'L' | 'R'; n: number } | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [speed, setSpeed] = useState(1);
  const [tracks, setTracks] = useState<IVideoTrack[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [postPlay, setPostPlay] = useState(false);
  const [ppCount, setPpCount] = useState(COUNT_S);
  const [autoplayEp, setAutoplayEp] = useState(true);
  const [autoplaySuggest, setAutoplaySuggest] = useState(false);

  const clock = useRef({ position: start, duration: 0, saved: 0 });
  const lastTap = useRef<{ at: number; side: Side; ctl: boolean } | null>(null);
  const ripTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postPlayRef = useRef(false);

  // ---- saved flags (desktop keeps them in localStorage) ----
  useEffect(() => {
    void SecureStore.getItemAsync(AP_EP_KEY).then((raw) => { if (raw) setAutoplayEp(raw === '1'); }).catch(() => {});
    void SecureStore.getItemAsync(AP_SUGGEST_KEY).then((raw) => { if (raw) setAutoplaySuggest(raw === '1'); }).catch(() => {});
  }, []);

  // ---- what the resume point belongs to ----
  const itemKind = info?.file.movieId ? 'movie' : info?.file.episodeId ? 'episode' : null;
  const itemId = info?.file.movieId || info?.file.episodeId || null;

  const save = (force = false, position = clock.current.position): Promise<unknown> => {
    const total = clock.current.duration;
    if (!itemKind || !itemId || !total || position < 5) return Promise.resolve();
    if (!force && Math.abs(position - clock.current.saved) < SAVE_EVERY) return Promise.resolve();
    clock.current.saved = position;
    return progressSave(api, offline, { itemKind, itemId, positionSeconds: position, durationSeconds: total });
  };
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });

  /**
   * Closing the player: save the spot, and past 90% mark the title watched (post-play already saved
   * the end). A finished episode's download goes when "Remove watched episodes" is on.
   */
  const leave = (): Promise<unknown> => {
    const { position, duration: total } = clock.current;
    const done = postPlayRef.current || (total > 0 && position / total > WATCHED_AT);
    if (done && itemKind === 'episode' && local && settings.autoDelete) removeNow([fileId]);
    if (postPlayRef.current) return Promise.resolve();
    return save(true).then(() => (done && itemKind && itemId ? watchedSave(api, offline, itemKind, itemId, true).catch(() => {}) : undefined));
  };
  const leaveRef = useRef(leave);
  useEffect(() => { leaveRef.current = leave; });

  useEffect(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setPaused(true);
        void saveRef.current(true);
      }
    });
    return () => {
      sub.remove();
      // The page underneath refetches on focus, before this save lands: refresh it again after.
      void leaveRef.current().then(() => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'playback' }));
      void ScreenOrientation.unlockAsync();
    };
  }, [queryClient]);

  useEffect(() => () => { if (ripTimer.current) clearTimeout(ripTimer.current); }, []);

  const streamUrl = switching ? undefined : info?.url;
  const hls = info?.mode === 'hls';
  /** A conversion's time 0 is this far into the file. */
  const offset = hls ? info.startSeconds || 0 : 0;
  /** How much of the current conversion the playlist has (its own clock). */
  const sessionLen = useRef(0);
  const source = useMemo(() => (streamUrl ? {
    uri: api.absolute(streamUrl),
    headers: api.token ? { Authorization: `Bearer ${api.token}` } : undefined,
    // A conversion already starts at the spot.
    startSeconds: hls ? 0 : req.start,
    hls,
    // A downloaded copy plays from the device.
    cacheKey: hls ? undefined : fileId,
  } : null), [streamUrl, api, hls, req.start, fileId]);

  /** Ask the server again from the current spot (new quality, audio track, or a seek outside the conversion). */
  const restartAt = (patch: Partial<IPlayRequest>) => {
    sessionLen.current = 0;
    setStarted(false);
    setReq((value) => ({ ...value, start: clock.current.position, ...patch, attempt: value.attempt + 1 }));
  };

  /**
   * Direct play failed to decode the video (the device claimed a codec it can't do): remember that
   * codec and let the server convert, from here. Once per player.
   */
  const fellBack = useRef(false);
  const fallBackToServer = () => {
    if (fellBack.current || offline || hls || !info) return false;
    fellBack.current = true;
    const codec = info.file.videoCodec || '';
    setError('');
    toast(`This device can’t play ${codecLabel(codec) || 'this video'} · converting on your server`);
    // Asked again once the codec is off the list, so the server converts.
    void (codec ? deviceCodecFailed(codec) : Promise.resolve()).then(() => restartAt({}));
    return true;
  };
  const hlsRetryAt = useRef(0);

  /**
   * The device took the video but never shows a frame (DivX / Xvid on some decoders: sound, black
   * screen, no error): convert on the server, as for a decoder error. Kept per stream.
   */
  const [framedUrl, setFramedUrl] = useState<string | null>(null);
  const framed = Boolean(streamUrl && framedUrl === streamUrl);

  // ---- controls: tap toggles them; they hide 4 s after the last touch while playing ----
  const playing = started && !paused && !postPlay;
  const expectPicture = Boolean(!hls && !framed && playing && !buffering && info?.file.videoCodec);
  useEffect(() => {
    if (!expectPicture) return;
    const timer = setTimeout(() => { fallBackToServer(); }, NO_PICTURE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expectPicture]);
  const showCtl = ctl && !locked && !postPlay;
  const showUnlock = ctl && locked && !postPlay;
  const touch = () => setNudge((n) => n + 1);
  useEffect(() => {
    if (!ctl || !playing || scrub !== null || sheet) return;
    const timer = setTimeout(() => setCtl(false), HIDE_MS);
    return () => clearTimeout(timer);
  }, [ctl, playing, scrub, sheet, nudge]);

  // ---- playback commands ----
  const seekTo = (absolute: number) => {
    const target = Math.min(Math.max(0, absolute), duration || absolute);
    clock.current.position = target;
    setCurrent(target);
    if (!hls) {
      void surface.current?.seekTo(target);
      return;
    }
    // Inside what's converted: seek the stream; anywhere else: convert again from there.
    const local = target - offset;
    if (local >= 0 && local <= sessionLen.current - 1) void surface.current?.seekTo(local);
    else restartAt({ start: target });
  };
  const skipBy = (seconds: number) => {
    touch();
    seekTo(clock.current.position + seconds);
  };
  const togglePlay = () => {
    if (!started) return;
    touch();
    setPaused((value) => !value);
  };
  const playFile = (id: string) => {
    if (offline && !here(id)) {
      toast(NOT_HERE);
      return;
    }
    router.replace({ pathname: '/play', params: { fileId: id } });
  };
  const exitPlayer = () => {
    if (router.canGoBack()) router.back();
    else if (info?.seriesId) router.replace({ pathname: '/show/[id]', params: { id: info.seriesId } });
    else if (info?.file.movieId) router.replace({ pathname: '/movie/[id]', params: { id: info.file.movieId } });
    else router.replace('/');
  };
  const serverAudioSet = (track: IAudioTrack) => {
    touch();
    if (track.index !== (info?.audioIndex ?? 0)) restartAt({ audioIndex: track.index });
  };
  const qualitySet = (id: string) => {
    touch();
    closeSheet();
    if (id !== (info?.quality || 'original')) restartAt({ quality: id, capped: false });
  };
  const audioSet = (track: IVideoTrack) => {
    touch();
    if (!track.supported) {
      toast('This device can’t play that audio');
      return;
    }
    void surface.current?.selectAudio(track.id);
  };
  const subtitleSet = (track: IVideoTrack | null) => {
    touch();
    void surface.current?.selectText(track ? track.id : null);
  };
  const openSheet = (kind: Exclude<Sheet, null>) => {
    touch();
    setSheet(kind);
  };
  const closeSheet = useCallback(() => {
    setSheet(null);
    setNudge((n) => n + 1);
  }, []);
  const lock = () => {
    setLocked(true);
    setCtl(false);
    toast('Screen locked · tap to show the unlock button');
  };
  const unlock = () => {
    setLocked(false);
    setCtl(true);
    touch();
  };

  // ---- derived (same rules as the desktop) ----
  const shown = scrub ?? current;
  const remaining = Math.max(0, duration - shown);
  const segments = info?.segments || [];
  const intro = segments.find((segment) => segment.kind === 'intro');
  const credits = segments.find((segment) => segment.kind === 'credits');
  const opening = segments.find((segment) => segment.kind === 'recap' || segment.kind === 'preview');
  const inOpening = Boolean(opening && shown >= opening.startSeconds && shown < opening.endSeconds - SKIP_HIDE_BEFORE_END);
  const inIntro = Boolean(intro && shown >= intro.startSeconds && shown < intro.endSeconds - SKIP_HIDE_BEFORE_END);
  const creditsStart = credits?.startSeconds ?? (duration > CREDITS_FALLBACK ? duration - CREDITS_FALLBACK : null);
  // Seek-bar notches where the recap ends, the intro starts and ends, and the credits start.
  const chapterMarks = [opening?.endSeconds, intro?.startSeconds, intro?.endSeconds, credits?.startSeconds]
    .filter((value): value is number => typeof value === 'number');
  const inCredits = Boolean(!postPlay && !upNextDismissed && duration > 0 && creditsStart != null && shown >= creditsStart && shown < duration - 0.05);
  const isMovie = Boolean(info?.file.movieId);
  const isEp = Boolean(info?.file.episodeId);

  const locateEpisode = (id?: string | null) => {
    if (!id || !series?.seasons) return null;
    for (const season of series.seasons) {
      const episode = season.episodes.find((row) => row.files.some((file) => file.id === id));
      if (episode) return { season, episode };
    }
    return null;
  };
  const currentLoc = locateEpisode(fileId);
  const nextLoc = locateEpisode(info?.nextFileId);
  const seasonFinale = Boolean(currentLoc && nextLoc && nextLoc.season.seasonNumber !== currentLoc.season.seasonNumber);
  const seriesFinale = Boolean(info?.file.episodeId && !info.nextFileId);
  const suggestMode = isMovie || seriesFinale;
  const autoplayOn = suggestMode ? autoplaySuggest : autoplayEp;
  // Offline, the next episode has to be on this tablet.
  const nextOk = Boolean(info?.nextFileId) && (!offline || here(info?.nextFileId));
  const showUpNext = inCredits && !suggestMode && nextOk;
  const showMovieCredits = inCredits && suggestMode;
  const heading = info?.title || (info ? info.file.basename.replace(/\.[^.]+$/, '') : 'Loading');
  const sourceQuality = qualityFromHeight(info?.file.height);
  /** The downloaded copy is what plays (a conversion streams from the server instead). */
  const playingLocal = local && !hls;
  // "Convert on server" is the source's size: badged like the original ("576p · Converted").
  const playingQuality = info?.quality && info.quality !== 'original' && info.quality !== 'convert'
    ? info.qualities?.find((row) => row.id === info.quality)?.label
    : sourceQuality;
  const badges = playingLocal ? ['Original']
    : hls ? [playingQuality, 'Converted'].filter((label): label is string => Boolean(label))
      : [sourceQuality, hdrLabel(info?.file.hdrKind)].filter((label): label is string => Boolean(label));
  const currentSeason = currentLoc?.season
    || series?.seasons?.find((season) => season.seasonNumber === info?.seasonNumber)
    || series?.seasons?.[0];
  const nextEpisode = nextLoc?.episode;
  const audioTracks = tracks.filter((track) => track.type === 'audio');
  const textTracks = tracks.filter((track) => track.type === 'text');
  const subtitleOn = textTracks.some((track) => track.selected);
  const laterEpisodes = (nextLoc?.season.episodes || []).filter((episode) => episode.episodeNumber > (nextLoc?.episode.episodeNumber || 0)).slice(0, 4);

  // Subtitles sit above the seek track and time row while the controls show.
  const controlsHeight = 24 + 40 + 4 + (isEp ? 48 : 20);
  const subtitleLift = showCtl ? controlsHeight / Math.max(1, winH) : 0;

  // ---- post-play and autoplay ----
  const [similarMoviesOnline, setSimilarMovies] = useState<IMovieCard[]>([]);
  const [featuredMovieOnline, setFeaturedMovie] = useState<IMovieCard | null>(null);
  const [similarShowsOnline, setSimilarShows] = useState<ISeriesCard[]>([]);
  const [featuredShowOnline, setFeaturedShow] = useState<ISeriesCard | null>(null);
  // Offline: suggestions come from what's on this tablet.
  const localTitles = offline ? downloadedTitles(index, items) : null;
  const thisMovie = info?.file.movieId ? storedMovie(index, info.file.movieId) : null;
  const similarMovies = localTitles ? (thisMovie ? similarAmong(thisMovie, localTitles.movies, 8) : []) : similarMoviesOnline;
  const featuredMovie = localTitles ? similarMovies[0] ?? null : featuredMovieOnline;
  const similarShows = localTitles ? (series ? similarAmong(series, localTitles.shows, 8) : []) : similarShowsOnline;
  const featuredShow = localTitles ? similarShows[0] ?? null : featuredShowOnline;

  const openPostPlay = () => {
    if (postPlayRef.current) return;
    postPlayRef.current = true;
    setPostPlay(true);
    setPpCount(COUNT_S);
    setSheet(null);
    setPaused(true);
    // Watched: the server marks it at the end.
    void saveRef.current(true, clock.current.duration);
  };

  const playEpisode = (episode?: IEpisode | null) => {
    const id = episodeFileId(episode);
    if (id) playFile(id);
  };
  const playMovieId = (id: string) => {
    if (offline) {
      const movie = storedMovie(index, id);
      const file = movie ? movieLocalFile(movie, items) : null;
      if (file) playFile(file);
      else router.replace({ pathname: '/movie/[id]', params: { id } });
      return;
    }
    void api.movie(id).then((movie) => {
      const file = movie.files?.[0]?.id;
      if (file) playFile(file);
      else router.replace({ pathname: '/movie/[id]', params: { id } });
    }).catch(() => {});
  };
  const playSeriesId = (id: string) => {
    if (offline) {
      const episodes = (storedShow(index, id)?.seasons || []).flatMap((season) => season.episodes).filter((episode) => here(episodeFileId(episode)));
      const next = episodes.find((episode) => !episode.playback.watched) || episodes[0];
      if (next) playFile(episodeFileId(next));
      else router.replace({ pathname: '/show/[id]', params: { id } });
      return;
    }
    void api.show(id).then((show) => {
      const episodes = (show.seasons || []).flatMap((season) => season.episodes);
      const next = episodes.find((episode) => !episode.playback.watched && episodeFileId(episode)) || episodes.find((episode) => episodeFileId(episode));
      const file = episodeFileId(next);
      if (file) playFile(file);
      else router.replace({ pathname: '/show/[id]', params: { id } });
    }).catch(() => {});
  };
  const replay = () => {
    postPlayRef.current = false;
    setPostPlay(false);
    setUpNextDismissed(false);
    setPpCount(COUNT_S);
    seekTo(0);
    setPaused(false);
  };
  const playNext = () => {
    if (!suggestMode && offline && info?.nextFileId && !here(info.nextFileId)) {
      toast('Next episode isn’t on this tablet');
      return;
    }
    if (nextLoc) {
      toast(`Now playing · ${nextLoc.episode.title}`);
      playEpisode(nextLoc.episode);
    } else if (info?.nextFileId && !suggestMode) {
      playFile(info.nextFileId);
    } else if (suggestMode && featuredMovie?.id) {
      toast(`Now playing · ${featuredMovie.title}`);
      playMovieId(featuredMovie.id);
    } else if (suggestMode && featuredShow?.id) {
      toast(`Now playing · ${featuredShow.title}`);
      playSeriesId(featuredShow.id);
    }
  };
  const toggleAutoplay = () => {
    if (suggestMode) {
      const next = !autoplaySuggest;
      setAutoplaySuggest(next);
      void SecureStore.setItemAsync(AP_SUGGEST_KEY, next ? '1' : '0').catch(() => {});
    } else {
      const next = !autoplayEp;
      setAutoplayEp(next);
      void SecureStore.setItemAsync(AP_EP_KEY, next ? '1' : '0').catch(() => {});
    }
    setPpCount(COUNT_S);
  };

  // Up Next: autoplay 15 s before the end.
  const upNextStarted = useRef(false);
  useEffect(() => {
    if (!showUpNext) {
      upNextStarted.current = false;
      return;
    }
    if (scrub !== null || !autoplayEp || !nextOk || !info?.nextFileId || remaining > 15 || upNextStarted.current) return;
    upNextStarted.current = true;
    // nextOk: offline, it's on this tablet.
    router.replace({ pathname: '/play', params: { fileId: info.nextFileId } });
  }, [showUpNext, autoplayEp, nextOk, info?.nextFileId, remaining, scrub]);

  useEffect(() => {
    if (!postPlay || !autoplayOn) return;
    const timer = setInterval(() => {
      setPpCount((left) => {
        if (left <= 1) {
          clearInterval(timer);
          return 0;
        }
        return left - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [postPlay, autoplayOn]);

  // The countdown ran out: play what's next (through a ref: playNext changes every render).
  const playNextRef = useRef(playNext);
  useEffect(() => { playNextRef.current = playNext; });
  const postPlayStarted = useRef(false);
  useEffect(() => {
    if (!postPlay) {
      postPlayStarted.current = false;
      return;
    }
    if (!autoplayOn || ppCount > 0 || postPlayStarted.current) return;
    postPlayStarted.current = true;
    playNextRef.current();
  }, [postPlay, autoplayOn, ppCount]);

  useEffect(() => {
    const movieId = info?.file.movieId;
    if (!movieId || !suggestMode || offline) return;
    let cancelled = false;
    // next: the next film of its collection (if owned) comes first.
    void api.movieSimilar(movieId, true).then((rows) => {
      if (cancelled) return;
      setSimilarMovies(rows);
      if (rows[0]) void api.movie(rows[0].id).then((full) => { if (!cancelled) setFeaturedMovie(full); }).catch(() => {});
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [api, info?.file.movieId, suggestMode, offline]);

  useEffect(() => {
    if (!seriesFinale || !series || offline) return;
    let cancelled = false;
    void api.seriesSimilar(series.id).then((rows) => {
      if (cancelled) return;
      const picks = rows.slice(0, 8);
      setSimilarShows(picks);
      if (picks[0]) void api.show(picks[0].id).then((full) => { if (!cancelled) setFeaturedShow(full); }).catch(() => {});
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [api, seriesFinale, series, offline]);

  // ---- touch: tap toggles the controls, double-tap the left / right 35% skips ----
  const onSurfaceTap = (event: GestureResponderEvent) => {
    const x = event.nativeEvent.pageX / Math.max(1, winW);
    const side: Side = x < 0.35 ? 'L' : x > 0.65 ? 'R' : 'C';
    const now = event.nativeEvent.timestamp;
    const previous = lastTap.current;
    lastTap.current = { at: now, side, ctl };
    touch();
    if (locked) {
      setCtl((value) => !value);
      return;
    }
    if (previous && side !== 'C' && side === previous.side && now - previous.at < DOUBLE_TAP_MS) {
      // Second tap: the controls go back to how they were before the first, and it skips instead.
      lastTap.current = null;
      setCtl(previous.ctl);
      seekTo(clock.current.position + (side === 'L' ? -10 : 30));
      setRip((value) => ({ side, n: (value?.n || 0) + 1 }));
      if (ripTimer.current) clearTimeout(ripTimer.current);
      ripTimer.current = setTimeout(() => setRip(null), RIPPLE_MS);
      return;
    }
    setCtl((value) => !value);
  };

  // ---- seek track ----
  const onScrubRelease = (seconds: number) => {
    setScrub(null);
    touch();
    if (duration && seconds >= duration - 1.25) {
      openPostPlay();
      return;
    }
    seekTo(seconds);
  };

  // ---- sheets ----
  // A conversion carries one audio track: the server's list picks which (a new conversion).
  const serverAudio = hls ? info?.audioTracks || [] : [];
  const tracksRows: SheetRow[] = [
    ...(audioTracks.length || serverAudio.length ? [{ kind: 'header', label: 'Audio' } as const] : []),
    ...(hls
      ? serverAudio.map((track, index): SheetRow => ({
        key: `server-${track.index}`, label: serverTrackLabel(track, index), sub: serverTrackSub(track) || undefined, radio: true,
        on: track.index === (info?.audioIndex ?? 0), onPress: () => serverAudioSet(track),
      }))
      : audioTracks.map((track, index): SheetRow => ({
        key: track.id, label: trackLabel(track, index), sub: trackSub(track) || undefined, radio: true, on: track.selected, dim: !track.supported,
        onPress: () => audioSet(track),
      }))),
    { kind: 'header', label: 'Subtitles' },
    { key: 'off', label: 'Off', radio: true, on: !subtitleOn, onPress: () => subtitleSet(null) },
    ...textTracks.map((track, index): SheetRow => ({
      key: track.id, label: trackLabel(track, index), sub: trackSub(track) || undefined, radio: true, on: track.selected,
      onPress: () => subtitleSet(track),
    })),
  ];
  const codec = codecLabel(info?.file.videoCodec);
  const settingsRows: SheetRow[] = [
    { kind: 'header', label: 'Quality' },
    // Original: direct play when the device decodes it, else the server converts it at full size.
    // The lower ones are always the server's conversions. Offline (stored info): only Original.
    ...(playingLocal
      ? [{ key: 'local', label: 'Downloaded · Original', radio: true, on: true, onPress: touch } as SheetRow]
      : info?.qualities?.length && !offline
        ? info.qualities.map((row): SheetRow => ({
          key: row.id, label: row.id === 'original' && codec ? `${row.label} · ${codec}` : row.label, sub: row.sub, radio: true,
          on: row.id === (info.quality || 'original'), onPress: () => qualitySet(row.id),
        }))
        : [{
          key: 'original', label: sourceQuality ? `Original · ${sourceQuality}` : 'Original', sub: codec ? `Direct play · ${codec}` : 'Direct play',
          radio: true, on: true, onPress: touch,
        } as SheetRow]),
    { kind: 'header', label: 'Speed' },
    ...SPEEDS.map((value): SheetRow => ({
      key: String(value), label: `${value}×`, radio: true, on: speed === value, onPress: () => { touch(); setSpeed(value); },
    })),
    { kind: 'header', label: 'Autoplay' },
    { key: 'autoplay', label: suggestMode ? 'Autoplay suggestions' : 'Autoplay next episode', check: true, on: autoplayOn, onPress: () => { touch(); toggleAutoplay(); } },
  ];
  const episodeRowsSheet: SheetRow[] = (currentSeason?.episodes || []).map((episode) => {
    const file = episode.files[0];
    const playing = file?.id === fileId;
    const onTablet = here(file?.id);
    const minutes = runtimeLabel(episodeMinutes(episode));
    return {
      key: episode.id,
      label: `${episode.episodeNumber}. ${episode.title}`,
      right: [minutes, onTablet ? 'ON TABLET' : ''].filter(Boolean).join(' · ') || undefined,
      radio: true,
      on: playing,
      dim: !file || (offline && !onTablet),
      onPress: () => {
        if (playing) closeSheet();
        else if (file) playFile(file.id);
        else toast('No file for this episode yet');
      },
    };
  });
  const sheetTitle = sheet === 'tracks' ? 'Audio & subtitles'
    : sheet === 'settings' ? 'Quality & speed'
      : `${series?.title || heading} · ${currentSeason ? (currentSeason.title || `Season ${currentSeason.seasonNumber}`) : 'Episodes'}`;
  const sheetRows = sheet === 'tracks' ? tracksRows : sheet === 'settings' ? settingsRows : episodeRowsSheet;

  // ---- floating cards ----
  const floatB = ctl && !locked ? 150 : 40;
  const upNextTag = `${seasonFinale ? 'NEXT SEASON' : 'UP NEXT'}${autoplayEp ? ` · ${Math.max(0, Math.ceil(remaining - 15))}s` : ''}`;
  const upNextTitle = nextLoc && nextEpisode
    ? `S${nextLoc.season.seasonNumber} · E${nextEpisode.episodeNumber} — ${nextEpisode.title}`
    : (info?.nextTitle || 'Next episode');

  // ---- post-play content (same as the desktop) ----
  const counting = postPlay && autoplayOn;
  const apLabel = suggestMode ? 'Autoplay suggestions' : 'Autoplay next episode';
  const apSub = autoplayOn ? 'On · starts after 10s' : 'Off';
  const seriesTitle = series?.title || heading;
  const seasonN = currentLoc?.season.seasonNumber;
  const nextSeasonN = nextLoc?.season.seasonNumber;
  const seasonCount = currentLoc?.season.episodes.length || 0;
  const seriesCount = series?.episodeCount || series?.seasons?.reduce((n, s) => n + s.episodes.length, 0) || 0;
  const featuredMoviePick = featuredMovie || similarMovies[0] || null;
  const featuredShowPick = featuredShow || similarShows[0] || null;
  const episodeRows = (episodes: IEpisode[]): IPostPlayRow[] => episodes.map((episode) => ({
    id: episode.id,
    title: `E${episode.episodeNumber} — ${episode.title}`,
    meta: episodeMinutes(episode) ? runtimeLabel(episodeMinutes(episode)) : '',
    imageUrl: episode.stillUrl,
    onPick: () => playEpisode(episode),
  }));

  let ppFinishedTag = '✓ FINISHED';
  let ppFinishedLabel = heading;
  let ppKicker = '';
  let ppTitle = heading;
  let ppMeta = '';
  let ppSynopsis: string | null | undefined;
  let ppImage: string | null | undefined;
  let ppPlayStatic = '▶ Play';
  let ppSecondary = 'Back';
  let ppOnSecondary = exitPlayer;
  let ppRowTitle = '';
  let ppRows: IPostPlayRow[] = [];

  if (isMovie) {
    ppFinishedLabel = [info?.title || heading, info?.subtitle?.split(' · ')[0]].filter(Boolean).join(' · ');
    const nextInCollection = Boolean(featuredMoviePick && similarMovies.find((row) => row.id === featuredMoviePick.id)?.reason === 'Next in collection');
    ppKicker = nextInCollection ? 'NEXT IN THE COLLECTION' : `BECAUSE YOU WATCHED ${(info?.title || heading).toUpperCase()}`;
    ppTitle = featuredMoviePick?.title || 'More like this';
    ppMeta = [featuredMoviePick?.year, runtimeLabel(featuredMoviePick?.runtime), qualityMeta(featuredMoviePick?.quality, featuredMoviePick?.hdr), featuredMoviePick?.rating]
      .filter(Boolean).join(' · ');
    ppSynopsis = featuredMoviePick?.overview;
    ppImage = featuredMoviePick?.posterUrl || featuredMoviePick?.backdropUrl;
    ppSecondary = 'Back to Movies';
    ppRowTitle = 'More like this';
    ppRows = similarMovies.filter((row) => row.id !== featuredMoviePick?.id).slice(0, 5).map((row) => ({
      id: row.id,
      title: row.title,
      meta: [row.year ? String(row.year) : '', row.reason].filter(Boolean).join(' · '),
      imageUrl: row.posterUrl,
      onPick: () => router.replace({ pathname: '/movie/[id]', params: { id: row.id } }),
    }));
  } else if (seriesFinale) {
    const seasons = featuredShowPick?.seasonCount || featuredShowPick?.seasons?.length;
    const eps = featuredShowPick?.episodeCount;
    const firstSeason = featuredShowPick?.seasons?.[0];
    const firstEp = firstSeason?.episodes.find((episode) => episodeFileId(episode));
    ppFinishedTag = '✓ SERIES COMPLETE';
    ppFinishedLabel = `${seriesTitle} · ${seriesCount} of ${seriesCount} episodes watched`;
    ppKicker = `BECAUSE YOU WATCHED ${seriesTitle.toUpperCase()}`;
    ppTitle = featuredShowPick?.title || 'More shows like this';
    ppMeta = [seasons ? `${seasons} season${seasons === 1 ? '' : 's'}` : null, eps ? `${eps} episode${eps === 1 ? '' : 's'}` : null, featuredShowPick?.studios?.[0]]
      .filter(Boolean).join(' · ');
    ppSynopsis = featuredShowPick?.overview;
    ppImage = featuredShowPick?.backdropUrl || featuredShowPick?.posterUrl;
    ppPlayStatic = firstSeason && firstEp ? `▶ Play S${firstSeason.seasonNumber} E${firstEp.episodeNumber}` : '▶ Play';
    ppSecondary = 'Back to TV Shows';
    ppRowTitle = 'More shows like this';
    ppRows = similarShows.filter((row) => row.id !== featuredShowPick?.id).slice(0, 5).map((row) => ({
      id: row.id,
      title: row.title,
      meta: row.seasonCount ? `${row.seasonCount} season${row.seasonCount === 1 ? '' : 's'}` : '',
      imageUrl: row.backdropUrl || row.posterUrl,
      onPick: () => router.replace({ pathname: '/show/[id]', params: { id: row.id } }),
    }));
  } else if (seasonFinale && nextLoc && nextEpisode) {
    ppFinishedTag = `✓ SEASON ${seasonN} COMPLETE`;
    ppFinishedLabel = `${seriesTitle} · ${seasonCount} of ${seasonCount} episodes watched`;
    ppKicker = `SEASON ${nextSeasonN} · E${nextEpisode.episodeNumber}`;
    ppTitle = nextEpisode.title;
    ppMeta = [episodeMinutes(nextEpisode) ? runtimeLabel(episodeMinutes(nextEpisode)) : null, nextEpisode.airDate?.slice(0, 4) || (series?.year ? String(series.year) : ''), `${nextLoc.season.episodes.length} episodes in season`]
      .filter(Boolean).join(' · ');
    ppSynopsis = nextEpisode.overview;
    ppImage = nextEpisode.stillUrl;
    ppPlayStatic = `▶ Start Season ${nextSeasonN}`;
    ppSecondary = 'All seasons';
    ppRowTitle = nextLoc.season.title || `Season ${nextSeasonN}`;
    ppRows = episodeRows(laterEpisodes);
  } else if (nextLoc && nextEpisode) {
    ppFinishedLabel = `${seriesTitle} · S${seasonN} E${currentLoc?.episode.episodeNumber} — ${currentLoc?.episode.title || heading}`;
    ppKicker = `UP NEXT · S${nextLoc.season.seasonNumber} · E${nextEpisode.episodeNumber}`;
    ppTitle = nextEpisode.title;
    ppMeta = [episodeMinutes(nextEpisode) ? runtimeLabel(episodeMinutes(nextEpisode)) : null, nextEpisode.airDate?.slice(0, 4) || (series?.year ? String(series.year) : '')]
      .filter(Boolean).join(' · ');
    ppSynopsis = nextEpisode.overview;
    ppImage = nextEpisode.stillUrl;
    ppPlayStatic = `▶ Play E${nextEpisode.episodeNumber}`;
    ppSecondary = 'All episodes';
    ppRowTitle = `Later in Season ${nextLoc.season.seasonNumber}`;
    ppRows = episodeRows(laterEpisodes);
  }
  const ppPlayLabel = counting ? `Playing in ${ppCount}s` : ppPlayStatic;

  // ---- layout ----
  const sideTop = Math.max(24, insets.left + 16, insets.right + 16);
  const side = Math.max(32, insets.left + 16, insets.right + 16);
  const waitingCover = !started || buffering;
  const loadMessage = offline && !storedInfo ? NOT_HERE
    : !info && loadError ? (loadError instanceof Error ? loadError.message : 'Playback failed') : '';
  const eatTouch = () => true;

  return (
    <View style={styles.screen}>
      <StatusBar hidden />
      <NavigationBar hidden />

      <VideoSurface
        ref={surface}
        style={StyleSheet.absoluteFill}
        source={source}
        paused={paused || postPlay}
        speed={speed}
        subtitleLift={subtitleLift}
        onStatus={(status, _isPlaying, playWhenReady) => {
          setBuffering(status === 'buffering' || status === 'idle');
          if (status === 'ready') setStarted(true);
          if (status === 'ended') openPostPlay();
          // Paused by Android (headphones unplugged): the button follows.
          if (status === 'ready' && !playWhenReady && !paused && !postPlayRef.current) setPaused(true);
        }}
        onProgress={(progress) => {
          if (switching) return;
          // A conversion's clock starts at `offset`; its "duration" is how much is converted so far.
          const position = offset + progress.positionSeconds;
          if (hls) sessionLen.current = progress.durationSeconds;
          const total = hls ? (info?.duration || offset + progress.durationSeconds) : progress.durationSeconds;
          if (scrub === null) setCurrent(position);
          clock.current.position = position;
          if (total) {
            clock.current.duration = total;
            setDuration(total);
          }
          setBuffered(offset + progress.bufferedSeconds);
          void save();
          if (total && position >= total - 0.35) openPostPlay();
        }}
        onFirstFrame={() => setFramedUrl(streamUrl ?? null)}
        onTracks={(list) => {
          setTracks(list);
          // Nothing here decodes the picture (it would play sound only): the server converts it.
          const video = list.filter((track) => track.type === 'video');
          if (video.length && !video.some((track) => track.supported) && fallBackToServer()) return;
          // The file has a picture but nothing took it (sound only): the same.
          const audioReady = list.some((track) => track.type === 'audio');
          if (audioReady && info?.file.videoCodec && !video.some((track) => track.selected) && fallBackToServer()) return;
          const audio = list.filter((track) => track.type === 'audio');
          if (audio.length && !audio.some((track) => track.supported)) {
            setNotice(`This file’s audio (${mimeCodec(audio[0].mimeType) || 'format'}) can’t play on this device yet, so there’s no sound.`);
          }
        }}
        onError={(message, code) => {
          if (DECODER_ERRORS.has(code) && /video/i.test(message) && fallBackToServer()) return;
          // A broken conversion (reaped while paused, server restarted): convert again from here.
          if (hls && !offline && Date.now() - hlsRetryAt.current > HLS_RETRY_MS) {
            hlsRetryAt.current = Date.now();
            restartAt({});
            return;
          }
          setError(message);
        }}
      />

      {/* Tap / double-tap layer under the controls. */}
      {!postPlay ? <Pressable style={StyleSheet.absoluteFill} onPress={onSurfaceTap} /> : null}

      {rip && !postPlay ? <Ripple key={rip.n} side={rip.side} width={winW} height={winH} /> : null}

      {waitingCover && !error ? (
        <View pointerEvents="none" style={[styles.cover, { backgroundColor: started ? '#00000059' : '#000' }]}>
          <NinjaEqLoader size={88} />
          <Text style={styles.buffering}>BUFFERING</Text>
        </View>
      ) : null}
      {error || loadMessage ? <Text style={[styles.error, { top: 96 }]}>{error || loadMessage}</Text> : null}

      {showCtl ? (
        <FadeIn style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <LinearGradient
            pointerEvents="none"
            colors={['#000000b3', '#00000000', '#00000000', '#000000d9']}
            locations={[0, 0.24, 0.6, 1]}
            style={StyleSheet.absoluteFill}
          />

          <View style={[styles.top, { paddingLeft: sideTop, paddingRight: sideTop }]} pointerEvents="box-none">
            <CircleBtn label="Back" onPress={exitPlayer}><BackIcon size={24} /></CircleBtn>
            <View style={styles.titleCol} pointerEvents="none">
              <Text style={styles.title} numberOfLines={1}>{heading}</Text>
              {info?.subtitle || badges.length ? (
                <View style={styles.subline}>
                  {info?.subtitle ? <Text style={styles.subText}>{info.subtitle}</Text> : null}
                  {info?.subtitle && badges.length ? <Text style={styles.dot}>·</Text> : null}
                  {badges.map((label) => <Text key={label} style={styles.badge}>{label}</Text>)}
                  {playingLocal ? (
                    <View style={styles.localTag}>
                      <SavedMark size={12} />
                      <Text style={styles.localText}>On this tablet</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <CircleBtn label="Audio and subtitles" onPress={() => openSheet('tracks')}><TracksIcon /></CircleBtn>
            <CircleBtn label="Quality and speed" onPress={() => openSheet('settings')}><SettingsIcon /></CircleBtn>
            <CircleBtn label="Lock" onPress={lock}><LockIcon /></CircleBtn>
          </View>

          <View style={styles.centerWrap} pointerEvents="box-none">
            <View style={styles.centerRow} pointerEvents="box-none">
              <CircleBtn label="Back 10 seconds" size={64} onPress={() => skipBy(-10)}>
                <Back10Icon size={36} />
                <Text style={[styles.skipNum, { left: 12 }]}>10</Text>
              </CircleBtn>
              <Pressable
                onPress={togglePlay}
                disabled={!started}
                accessibilityRole="button"
                accessibilityLabel={paused ? 'Play' : 'Pause'}
                style={({ pressed }) => [styles.playBtn, pressed && { backgroundColor: '#FFFFFF' }, !started && { opacity: 0.5 }]}
              >
                {paused && started ? <View style={{ marginLeft: 3 }}><PlayIcon size={32} /></View> : <PauseIcon size={32} />}
              </Pressable>
              <CircleBtn label="Forward 30 seconds" size={64} onPress={() => skipBy(30)}>
                <Fwd30Icon size={36} />
                <Text style={[styles.skipNum, { left: 32 }]}>30</Text>
              </CircleBtn>
            </View>
          </View>

          <View style={[styles.bottom, { paddingLeft: side, paddingRight: side }]} onStartShouldSetResponder={eatTouch}>
            <ScrubBar
              position={current}
              duration={duration}
              buffered={buffered}
              marks={chapterMarks}
              scrub={scrub}
              onScrub={setScrub}
              onRelease={onScrubRelease}
              onCancel={() => setScrub(null)}
            />
            <View style={styles.row}>
              <Text style={styles.time}>
                {timeLabel(shown)}
                <Text style={{ color: P.text3 }}> / {timeLabel(duration)}</Text>
              </Text>
              {isEp ? (
                <>
                  <Pressable
                    onPress={() => {
                      if (!info?.nextFileId) toast('This is the last episode');
                      else if (!nextOk) toast('Next episode isn’t on this tablet');
                      else playFile(info.nextFileId);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Next episode"
                    style={({ pressed }) => [styles.next, { opacity: nextOk ? 1 : 0.35 }, pressed && { backgroundColor: P.hover }]}
                  >
                    <SkipIcon color={P.ink} size={20} />
                    <Text style={styles.nextText}>Next</Text>
                  </Pressable>
                  <CircleBtn label="Episodes" onPress={() => openSheet('episodes')}><EpisodesIcon /></CircleBtn>
                </>
              ) : null}
            </View>
          </View>
        </FadeIn>
      ) : null}

      {showUnlock ? (
        <FadeIn style={styles.unlockWrap} pointerEvents="box-none">
          <Pressable onPress={unlock} style={styles.unlock} accessibilityRole="button">
            <LockIcon size={18} color={P.accent} width={2} />
            <Text style={styles.unlockText}>Tap to unlock</Text>
          </Pressable>
        </FadeIn>
      ) : null}

      {notice ? (
        <View style={[styles.notice, { left: side + 56, right: side }]}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable onPress={() => setNotice('')} hitSlop={8}><Text style={styles.noticeOk}>OK</Text></Pressable>
        </View>
      ) : null}

      {!locked && !postPlay && inOpening && opening ? (
        <SkipPill
          label={opening.kind === 'recap' ? 'Skip recap' : 'Skip preview'}
          onPress={() => { touch(); seekTo(opening.endSeconds + SKIP_PAST_END); }}
          style={[styles.float, { right: side, bottom: floatB }]}
        />
      ) : null}
      {!locked && !postPlay && inIntro && intro ? (
        <SkipPill
          label="Skip intro"
          onPress={() => { touch(); seekTo(intro.endSeconds + SKIP_PAST_END); }}
          style={[styles.float, { right: side, bottom: floatB }]}
        />
      ) : null}

      {!locked && showUpNext && info?.nextFileId ? (
        <FadeIn style={[styles.upNext, { right: side, bottom: floatB }]}>
          <View onStartShouldSetResponder={eatTouch} style={{ gap: 12 }}>
            <View style={styles.upNextRow}>
              <Art url={nextEpisode?.stillUrl} title={upNextTitle} width={112} style={styles.upNextStill} />
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text style={styles.upNextTag}>{upNextTag}</Text>
                <Text style={styles.upNextTitle} numberOfLines={2}>{upNextTitle}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable onPress={() => setUpNextDismissed(true)} style={({ pressed }) => [styles.upNextHide, pressed && { backgroundColor: P.hover }]}>
                <Text style={styles.upNextHideText}>Hide</Text>
              </Pressable>
              <Pressable
                onPress={() => { if (info.nextFileId) playFile(info.nextFileId); }}
                style={({ pressed }) => [styles.upNextPlay, pressed && { backgroundColor: '#FFFFFF' }]}
              >
                <Text style={styles.upNextPlayText}>Play now</Text>
              </Pressable>
            </View>
          </View>
        </FadeIn>
      ) : null}

      {!locked && showMovieCredits ? (
        <View style={[styles.float, styles.creditsRow, { right: side, bottom: floatB }]}>
          <Pressable onPress={() => setUpNextDismissed(true)} style={({ pressed }) => [styles.watchCredits, pressed && { backgroundColor: '#26262D' }]}>
            <Text style={styles.watchCreditsText}>Watch credits</Text>
          </Pressable>
          <SkipPill label="More like this" onPress={openPostPlay} />
        </View>
      ) : null}

      <ListSheet
        visible={sheet !== null && !postPlay}
        title={sheetTitle}
        sub={sheet === 'settings' && playingLocal ? 'Playing the copy on this tablet' : undefined}
        rows={sheetRows}
        onClose={closeSheet}
      />

      {postPlay ? (
        <PostPlayScreen
          finishedTag={ppFinishedTag}
          finishedLabel={ppFinishedLabel}
          onBack={exitPlayer}
          onReplay={replay}
          kicker={ppKicker}
          title={ppTitle}
          meta={ppMeta}
          synopsis={ppSynopsis}
          imageUrl={ppImage}
          playLabel={ppPlayLabel}
          secondaryLabel={ppSecondary}
          onSecondary={ppOnSecondary}
          onPlay={playNext}
          counting={counting}
          countLeft={ppCount}
          autoplayOn={autoplayOn}
          autoplayLabel={apLabel}
          autoplaySub={apSub}
          onToggleAutoplay={toggleAutoplay}
          rowTitle={ppRowTitle}
          rows={ppRows}
          posters={isMovie}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  cover: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 16, zIndex: 20 },
  buffering: { fontFamily: fonts.mono, fontSize: 12, letterSpacing: 0.7, color: P.text2 },
  error: { position: 'absolute', left: 32, right: 32, textAlign: 'center', color: '#f87171', fontFamily: fonts.ui, fontSize: 15, zIndex: 10 },
  top: { position: 'absolute', left: 0, right: 0, top: 0, paddingTop: 20, paddingBottom: 20, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  titleCol: { flex: 1, minWidth: 0, gap: 6, paddingTop: 4 },
  title: { fontFamily: fonts.uiSemi, fontSize: 19, color: P.ink },
  subline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  subText: { fontFamily: fonts.ui, fontSize: 14, color: P.ink2 },
  dot: { fontFamily: fonts.ui, fontSize: 14, color: P.text3 },
  badge: {
    fontFamily: fonts.monoMedium, fontSize: 11, color: P.ink2, borderWidth: 1, borderColor: '#ffffff2e', borderRadius: 4,
    paddingHorizontal: 6, paddingVertical: 1,
  },
  localTag: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  localText: { fontFamily: fonts.ui, fontSize: 12, color: P.accent },
  centerWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  centerRow: { flexDirection: 'row', alignItems: 'center', gap: 56 },
  skipNum: {
    position: 'absolute', top: 31, width: 20, height: 14, textAlign: 'center', fontFamily: fonts.uiSemi, fontSize: 12, lineHeight: 14,
    fontVariant: ['tabular-nums'], color: P.ink, includeFontPadding: false,
  },
  playBtn: { width: 80, height: 80, borderRadius: 40, backgroundColor: P.ink, alignItems: 'center', justifyContent: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: 24 },
  row: { marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 8 },
  time: { fontFamily: fonts.mono, fontSize: 15, color: P.ink },
  next: { marginLeft: 'auto', height: 48, paddingLeft: 14, paddingRight: 18, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 8 },
  nextText: { fontFamily: fonts.uiMedium, fontSize: 15, color: P.ink },
  unlockWrap: { position: 'absolute', left: 0, right: 0, top: 32, alignItems: 'center' },
  unlock: {
    height: 52, paddingHorizontal: 22, borderRadius: 26, backgroundColor: '#141417e6', borderWidth: 1, borderColor: P.line,
    flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  unlockText: { fontFamily: fonts.uiMedium, fontSize: 15, color: P.ink },
  float: { position: 'absolute' },
  notice: {
    position: 'absolute', top: 96, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 12,
    borderRadius: 10, backgroundColor: P.panel, borderWidth: 1, borderColor: P.line,
  },
  noticeText: { flex: 1, fontFamily: fonts.ui, fontSize: 14, color: P.ink },
  noticeOk: { fontFamily: fonts.uiSemi, fontSize: 14, color: P.accent },
  upNext: {
    position: 'absolute', width: 340, borderRadius: 12, backgroundColor: '#141417e6', borderWidth: 1, borderColor: P.line, padding: 14,
  },
  upNextRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  upNextStill: { width: 112, aspectRatio: 16 / 9, borderRadius: 6 },
  upNextTag: { fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.66, color: P.accent },
  upNextTitle: { fontFamily: fonts.uiMedium, fontSize: 15, lineHeight: 19.5, color: P.ink },
  upNextHide: { flex: 1, height: 44, borderRadius: 8, borderWidth: 1, borderColor: P.line, alignItems: 'center', justifyContent: 'center' },
  upNextHideText: { fontFamily: fonts.uiMedium, fontSize: 15, color: P.ink },
  upNextPlay: { flex: 1, height: 44, borderRadius: 8, backgroundColor: P.ink, alignItems: 'center', justifyContent: 'center' },
  upNextPlayText: { fontFamily: fonts.uiSemi, fontSize: 15, color: P.bg },
  creditsRow: { flexDirection: 'row', gap: 8 },
  watchCredits: {
    height: 52, borderRadius: 10, borderWidth: 1, borderColor: P.line, backgroundColor: '#141417e6', paddingHorizontal: 22, justifyContent: 'center',
  },
  watchCreditsText: { fontFamily: fonts.uiMedium, fontSize: 16, color: P.ink },
});
