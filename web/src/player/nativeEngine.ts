import { IDisplayState, IEngineHandlers, ILoadOptions, IPlayerEngine, ISubtitleTrack } from './engine';

/**
 * Desktop app (desktop-electron; also desktop-qt-legacy): mpv plays the file in a native window
 * under this (transparent) page.
 * Everything plays directly; audio and subtitle tracks come from mpv. Available when the shell
 * provides window.mediaNinja.player.
 */

interface IMpvTrack {
  id: number;
  type: 'video' | 'audio' | 'sub';
  title?: string;
  lang?: string;
  codec?: string;
  forced?: boolean;
  default?: boolean;
  external?: boolean;
  selected?: boolean;
}

const LANGS: Record<string, string> = {
  en: 'English', eng: 'English', fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German',
  es: 'Spanish', spa: 'Spanish', it: 'Italian', ita: 'Italian', ja: 'Japanese', jpn: 'Japanese', pt: 'Portuguese', por: 'Portuguese',
  nl: 'Dutch', dut: 'Dutch', nld: 'Dutch', ru: 'Russian', rus: 'Russian', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  ko: 'Korean', kor: 'Korean', sv: 'Swedish', swe: 'Swedish', fa: 'Persian', per: 'Persian', fas: 'Persian', ar: 'Arabic', ara: 'Arabic',
};

const langName = (lang?: string) => {
  if (!lang) return '';
  const base = lang.toLowerCase().split(/[-_]/)[0];
  return LANGS[base] || lang;
};

const subtitleTrack = (track: IMpvTrack): ISubtitleTrack => {
  const name = langName(track.lang);
  const label = name || track.title || `Track ${track.id}`;
  const sub = [
    name && track.title && track.title !== name ? track.title : '',
    track.forced ? 'Forced' : '',
    track.codec ? track.codec.toUpperCase() : '',
    track.external ? 'External' : '',
  ].filter(Boolean).join(' · ');
  return { id: track.id, label, sub };
};

export const nativePlayerAvailable = () => Boolean(window.mediaNinja?.player);

export const createNativeEngine = (handlers: IEngineHandlers): IPlayerEngine => {
  const api = window.mediaNinja!.player!;
  let paused = true;
  let muted = false;
  let volume = 1;
  let duration = 0;
  let loading = false;
  let loaded = false;

  // Breadcrumbs: the desktop shell copies "[native]" console lines into its log.
  const trace = (...parts: unknown[]) => console.info('[native]', ...parts);
  let readyTimer = 0;
  const ready = (why: string) => {
    if (!loading || !loaded) return;
    loading = false;
    window.clearTimeout(readyTimer);
    trace('ready', why);
    handlers.onReady();
  };

  let offs: Array<() => void> = [];
  const subscribe = () => [
    api.on('loaded', () => {
      loaded = true;
      trace('file opened');
      // mpv shows black until its first frame, so revealing early can't show a frozen picture.
      // Don't wait on the clock alone: it never ticks if playback starts paused.
      window.clearTimeout(readyTimer);
      readyTimer = window.setTimeout(() => ready('opened'), 400);
    }),
    api.on('time', (value) => {
      const time = typeof value === 'number' ? value : 0;
      ready('clock');
      handlers.onTime(time, duration || time);
    }),
    api.on('duration', (value) => { duration = typeof value === 'number' ? value : 0; }),
    api.on('paused', (value) => {
      paused = Boolean(value);
      handlers.onPlayState(paused);
    }),
    api.on('buffering', (value) => {
      trace('buffering', Boolean(value));
      handlers.onStall(Boolean(value));
    }),
    api.on('ended', () => handlers.onEnded()),
    api.on('volume', (value) => {
      volume = Math.min(1, Math.max(0, (Number(value) || 0) / 100));
      handlers.onVolume(volume, muted);
    }),
    api.on('muted', (value) => {
      muted = Boolean(value);
      handlers.onVolume(volume, muted);
    }),
    api.on('error', (value) => {
      loading = false;
      trace('error', value);
      handlers.onError(String(value || 'Playback error'));
    }),
    api.on('tracks', (value) => tracksApply(value)),
    api.on('display', (value) => handlers.onDisplay((value || {}) as IDisplayState)),
  ];

  function tracksApply(value: unknown) {
    const tracks = (Array.isArray(value) ? value : []) as IMpvTrack[];
    const subs = tracks.filter((track) => track.type === 'sub');
    const selected = subs.find((track) => track.selected)?.id ?? null;
    handlers.onSubtitles(subs.map(subtitleTrack), selected);
  }

  return {
    start: () => {
      if (offs.length) return;
      document.documentElement.classList.add('mn-native-video');
      offs = subscribe();
      // mpv only sends changes: start from its current state (e.g. it's already unpaused).
      void api.state().then((state) => {
        paused = Boolean(state.paused);
        muted = Boolean(state.muted);
        if (typeof state.volume === 'number') volume = Math.min(1, Math.max(0, state.volume / 100));
      });
      void window.mediaNinja?.display?.info().then((info) => handlers.onDisplay(info as IDisplayState));
    },
    native: true,
    // mpv plays everything as-is; the server never transcodes for it.
    sessionQuery: () => ({ profile: 'native' }),
    // mpv reports the file's own clock, even when it starts mid-file.
    timelineStart: () => 0,
    load: (session, options: ILoadOptions) => {
      loading = true;
      loaded = false;
      window.clearTimeout(readyTimer);
      trace('load', session.file.path || session.url, 'from', session.startSeconds || 0);
      duration = session.duration || session.file.duration || 0;
      api.setMuted(options.muted());
      api.setVolume(Math.round(options.volume * 100));
      void api.setSpeed?.(options.rate);
      // The shell opens the local file when it exists on this machine, else the stream URL.
      void api.load({
        path: session.file.path || undefined,
        url: new URL(session.url, window.location.href).href,
        startSeconds: session.startSeconds || 0,
      });
      // Loading always unpauses mpv; it won't report that if it was already unpaused.
      paused = false;
      handlers.onPlayState(false);
      // HDR and refresh-rate switching happen in the shell (DisplayMode), from what mpv decodes,
      // per Settings > Playback; stopping playback (destroy) puts the display back.
    },
    unload: () => {
      loading = false;
      window.clearTimeout(readyTimer);
    },
    get paused() { return paused; },
    get muted() { return muted; },
    play: () => { void api.play(); },
    pause: () => { void api.pause(); },
    canSeekInSession: () => true,
    seek: (playhead) => { void api.seek(playhead); },
    stopForRestart: () => { void api.pause(); },
    setVolume: (next) => {
      volume = next;
      void api.setVolume(Math.round(next * 100));
    },
    setMuted: (next) => {
      muted = next;
      void api.setMuted(next);
    },
    setRate: (rate) => { void api.setSpeed?.(rate); },
    // Server audio track N is mpv's audio track N+1 (both in stream order).
    setAudioTrack: (index) => {
      void api.setAudioTrack(index + 1);
      return true;
    },
    setSubtitle: (id) => { void api.setSubtitleTrack(id); },
    // mpv's window keeps its last frame on screen while it buffers.
    freezeFrame: () => false,
    destroy: () => {
      window.clearTimeout(readyTimer);
      offs.forEach((off) => off());
      offs = [];
      void api.stop();
      document.documentElement.classList.remove('mn-native-video');
    },
  };
};
