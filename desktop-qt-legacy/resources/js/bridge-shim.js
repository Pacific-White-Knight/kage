// Runs at document creation, after qwebchannel.js, in the page's main world.
// Builds window.mediaNinja (same shape as Electron's preload, plus player/display) synchronously,
// so the web app sees a desktop shell from its very first line; calls made before the
// QWebChannel connects are queued.
(() => {
  if (window.mediaNinja) return;

  let bridge = null;
  const queued = [];
  const call = (method, ...args) => new Promise((resolve) => {
    const run = (b) => b[method](...args, resolve);
    if (bridge) run(bridge);
    else queued.push(run);
  });

  const playerListeners = new Map();
  const clipboardListeners = new Set();
  const fullscreenListeners = new Set();
  const subscribe = (set, cb) => { set.add(cb); return () => { set.delete(cb); }; };

  const connect = () => {
    if (!(window.qt && window.qt.webChannelTransport)) { setTimeout(connect, 5); return; }
    // eslint-disable-next-line no-undef
    new QWebChannel(window.qt.webChannelTransport, (channel) => {
      bridge = channel.objects.bridge;
      bridge.playerEvent.connect((name, value) => {
        for (const cb of playerListeners.get(name) || []) cb(value);
        for (const cb of playerListeners.get('*') || []) cb(name, value);
      });
      bridge.clipboardUrls.connect((urls) => { for (const cb of clipboardListeners) cb(urls); });
      bridge.fullscreenChanged.connect((on) => { for (const cb of fullscreenListeners) cb(on); });
      queued.splice(0).forEach((run) => run(bridge));
    });
  };
  connect();

  window.mediaNinja = {
    isDesktop: true,
    shell: 'qt',
    pickFolder: () => call('pickFolder').then((path) => path || null),
    onClipboardUrls: (cb) => subscribe(clipboardListeners, cb),
    window: {
      minimize: () => call('windowMinimize'),
      maximize: () => call('windowMaximize'),
      close: () => call('windowClose'),
      startMove: () => call('windowStartMove'),
      setFullscreen: (on) => call('windowSetFullscreen', Boolean(on)),
      isFullscreen: () => call('windowIsFullscreen'),
      onFullscreenChange: (cb) => subscribe(fullscreenListeners, cb),
    },
    player: {
      load: (opts) => call('playerLoad', opts || {}),
      play: () => call('playerPlay'),
      pause: () => call('playerPause'),
      seek: (seconds) => call('playerSeek', Number(seconds) || 0),
      stop: () => call('playerStop'),
      setVolume: (volume) => call('playerSetVolume', Number(volume) || 0),
      setMuted: (muted) => call('playerSetMuted', Boolean(muted)),
      setSpeed: (speed) => call('playerSetSpeed', Number(speed) || 1),
      setAudioTrack: (id) => call('playerSetAudioTrack', Number(id)),
      setSubtitleTrack: (id) => call('playerSetSubtitleTrack', id == null ? -1 : Number(id)),
      /** Latest of every event, for a page that starts while something is already playing. */
      state: () => call('playerState'),
      /** name: time | duration | paused | buffering | ended | tracks | video | videoOut | hwdec | volume | muted | loaded | error | '*' */
      on: (name, cb) => {
        if (!playerListeners.has(name)) playerListeners.set(name, new Set());
        return subscribe(playerListeners.get(name), cb);
      },
    },
    display: {
      info: () => call('displayInfo'),
      setHdr: (on) => call('displaySetHdr', Boolean(on)),
      restoreHdr: () => call('displayRestoreHdr'),
      /** Settings > Playback: { autoHdr, hdrMetadata, matchRefresh, passthrough, subtitleScale } */
      settings: {
        get: () => call('displaySettings'),
        set: (changes) => call('displaySetSettings', changes || {}),
      },
    },
    /** Settings > Playback > Graphics: { mode, active, reverted }; a new mode needs restart(). */
    graphics: {
      get: () => call('graphicsSettings'),
      setMode: (mode) => call('graphicsSetMode', String(mode)),
      setUnlimitedFps: (on) => call('graphicsSetUnlimitedFps', Boolean(on)),
      restart: () => call('appRestart'),
    },
    debug: {
      info: () => call('debugInfo'),
    },
  };

  // With the 60 fps cap lifted (Settings > Playback > Graphics, --disable-frame-rate-limit), any
  // running CSS animation makes the page redraw back to back: thousands of frames a second, about
  // three CPU cores for the music player's equalizer. Endless keyframe animations (equalizer,
  // loading shimmer, spinners) are paused here and stepped by a timer at the display's refresh
  // rate instead. Scrolling and short transitions keep running unthrottled.
  const animationsGovern = (hz) => {
    const governed = new Map();  // animation -> performance.now() at its time 0
    let timer = 0;
    let scanQueued = false;
    const step = () => {
      const now = performance.now();
      for (const [animation, start] of governed) {
        const target = animation.effect && animation.effect.target;
        if (animation.playState === 'idle' || !target || !target.isConnected) governed.delete(animation);
        else animation.currentTime = now - start;
      }
      if (!governed.size) { clearInterval(timer); timer = 0; }
    };
    const scan = () => {
      scanQueued = false;
      for (const animation of document.getAnimations()) {
        if (governed.has(animation) || !(animation instanceof CSSAnimation) || animation.playState !== 'running') continue;
        if (animation.effect.getComputedTiming().iterations !== Infinity) continue;
        governed.set(animation, performance.now() - (animation.currentTime || 0));
        animation.pause();
      }
      if (governed.size && !timer) timer = setInterval(step, 1000 / hz);
    };
    document.addEventListener('animationstart', () => {
      if (!scanQueued) { scanQueued = true; setTimeout(scan, 0); }
    }, true);
    scan();
  };
  call('graphicsSettings').then((graphics) => {
    if (!graphics || !graphics.unlimitedFpsActive) return;
    call('displayInfo').then((info) => {
      const hz = info && info.refreshHz > 0 ? Math.min(info.refreshHz, 240) : 120;
      animationsGovern(hz);
    });
  });

  // QtWebEngine ignores `-webkit-app-region: drag`, so the web title bar (`.mn-drag`) moves the
  // window through the bridge instead; double-click maximises, like a native title bar.
  const interactive = 'a, button, input, select, textarea, form, [role="button"], .mn-no-drag';
  const dragTarget = (event) => event.button === 0
    && event.target instanceof Element
    && event.target.closest('.mn-drag')
    && !event.target.closest(interactive);
  window.addEventListener('mousedown', (event) => {
    if (dragTarget(event) && event.detail === 1) window.mediaNinja.window.startMove();
  }, true);
  window.addEventListener('dblclick', (event) => {
    if (dragTarget(event)) window.mediaNinja.window.maximize();
  }, true);
})();
