import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { focus } from '../nav/focus';
import { dispatch, inputStart, onPointerMode, setDefaultHandler } from '../nav/input';
import { Action, platform } from '../platform';
import { useAudio } from '../player/audio';
import { LiveSession } from '../player/LiveSession';
import { SCREENS } from '../screens';
import { ProfilesScreen } from '../screens/Profiles';
import { SignInScreen } from '../screens/SignIn';
import { Art } from '../ui/Art';
import { F } from '../ui/Focusable';
import { EqIcon, PauseIcon } from '../ui/icons';
import { Btn, Loading } from '../ui/parts';
import { Hints, Toast } from '../ui/overlays';
import { QuickMenu, quickMenuReturn, quickMenuToggle } from '../ui/QuickMenu';
import { SettingsPanel } from '../ui/SettingsPanel';
import { currentRoute, go, ROOTS, TABS, useRouter, WITH_NAV } from './router';
import { useSession } from './session';
import { useSettings } from './settings';
import { TopBar } from './TopBar';

const STAGE_W = 1920;
const STAGE_H = 1080;
/** Widest stage: 32:9 (super-ultrawide monitors). */
const STAGE_MAX_W = 3840;

/**
 * The stage is 1080 tall and at least 1920 wide. A wider window (ultrawide monitor) gets a wider
 * stage, up to 32:9, so pages use the width instead of sitting in pillarboxes; a narrower one
 * (16:10, 4:3) is letterboxed. TVs are 16:9: exactly 1920×1080.
 */
const fit = () => {
  const vv = window.visualViewport;
  const w = vv?.width || document.documentElement.clientWidth || window.innerWidth;
  const h = vv?.height || document.documentElement.clientHeight || window.innerHeight;
  const width = Math.min(STAGE_MAX_W, Math.max(STAGE_W, (w / h) * STAGE_H)) || STAGE_W;
  const scale = Math.min(w / width, h / STAGE_H) || 1;
  const dpr = window.devicePixelRatio || 1;
  return { width, scale, x: (w - width * scale) / 2, y: (h - STAGE_H * scale) / 2, edge: Number.isInteger(dpr) ? 0 : 1 / dpr };
};

/** The scaled stage (see `fit`), with the cursor hidden until the mouse moves. */
const Stage = ({ children }: { children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [{ width, scale, x, y, edge }, setFit] = useState(fit);
  const [pointer, setPointer] = useState(false);

  useLayoutEffect(() => {
    if (!ref.current) return undefined;
    focus.attach(ref.current);
    return () => focus.detach();
  }, []);

  useEffect(() => {
    const refit = () => setFit((prev) => {
      const next = fit();
      return next.width === prev.width && next.scale === prev.scale && next.x === prev.x && next.y === prev.y && next.edge === prev.edge ? prev : next;
    });
    window.addEventListener('resize', refit);
    const ro = new ResizeObserver(refit);
    ro.observe(document.documentElement);
    return () => {
      window.removeEventListener('resize', refit);
      ro.disconnect();
    };
  }, []);
  useEffect(() => focus.setScale(scale), [scale]);
  useEffect(() => onPointerMode(setPointer), []);

  return (
    <div className="stage-outer">
      <div
        ref={ref}
        className={`stage${pointer ? '' : ' no-cursor'}`}
        style={{ width, transform: `translate(${x}px,${y}px) scale(${scale})` }}
        onMouseMove={pointer ? (e) => focus.hover(e.target) : undefined}
      >
        {children}
      </div>
      {/* At a fractional Windows scale Chromium rounds the window up to whole CSS pixels (a 5120-pixel
          screen at 150% is laid out 3414 wide, not 3413.33): the device column past the screen's
          edge showed at the other edge, a line of whatever the page had there. Page colour there. */}
      {edge ? (
        <>
          <div className="edge-guard" style={{ top: 0, right: 0, bottom: 0, width: edge }} />
          <div className="edge-guard" style={{ left: 0, right: 0, bottom: 0, height: edge }} />
        </>
      ) : null}
    </div>
  );
};

/** Bottom-left: what's playing (music, podcast, book) while you browse; OK opens Now playing. */
const MiniPlayer = () => {
  const item = useAudio((s) => s.queue[s.index]);
  const playing = useAudio((s) => s.playing);
  const pct = useAudio((s) => (s.duration ? (s.position / s.duration) * 100 : 0));
  if (!item) return null;
  return (
    <F k="mini" onOk={() => go('nowPlaying')} style={{ position: 'absolute', left: 'var(--pad)', bottom: 16, zIndex: 35, width: 520, height: 80, padding: '10px 24px 10px 10px', borderRadius: 16, background: 'var(--s2)', border: '1.5px solid var(--line2)', boxShadow: '0 20px 50px #000000b3', display: 'flex', alignItems: 'center', gap: 16, overflow: 'hidden' }}>
      <Art src={item.cover} width={58} seed={item.album || item.title} style={{ width: 58, height: 58, borderRadius: 8 }} />
      <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="ellip" style={{ fontSize: 21, fontWeight: 600 }}>{item.title}</span>
        <span className="ellip" style={{ fontSize: 18, opacity: 0.72 }}>{item.artist}</span>
      </div>
      {playing ? <EqIcon size={26} /> : <PauseIcon size={24} />}
      <div style={{ position: 'absolute', left: 0, bottom: 0, height: 3, width: `${pct}%`, background: 'var(--gold)' }} />
    </F>
  );
};

/**
 * Back from a root screen, as on most TV apps: from anywhere in the page, up to its tab in the top
 * bar (the page glides back to its top), so a long grid never has to be scrolled back by hand.
 * From the top bar: Home, then the quick menu (where Exit Big Picture is), so a stray Back never
 * leaves.
 */
const back = () => {
  // A screen opened from the quick menu: back to where you were, with the menu open.
  if (quickMenuReturn()) return;
  const router = useRouter.getState();
  if (router.pop()) return;
  const top = currentRoute();
  if (!focus.el()?.closest('[data-nav]')) {
    focus.focusKey(`tab-${top.screen}`, true);
    return;
  }
  if (top.screen !== 'home') {
    go('home');
    return;
  }
  quickMenuToggle();
};

const defaultAction = (action: Action) => {
  const music = useAudio.getState();
  switch (action) {
    case 'up':
    case 'down':
    case 'left':
    case 'right':
      focus.move(action);
      return;
    case 'ok':
      focus.activate();
      return;
    case 'menu':
      quickMenuToggle();
      return;
    case 'back':
      back();
      return;
    case 'tabPrev':
    case 'tabNext': {
      const keys = TABS.map(([k]) => k);
      const i = Math.max(0, keys.indexOf(useRouter.getState().tab));
      go(keys[(i + (action === 'tabNext' ? 1 : keys.length - 1)) % keys.length]);
      return;
    }
    case 'playPause':
    case 'play':
    case 'pause':
      if (music.queue.length) music.toggle();
      return;
    case 'next':
      if (music.queue.length) music.next();
      return;
    case 'previous':
      if (music.queue.length) music.prev();
      return;
    default:
  }
};

/** The signed-in app: the current screen, the top bar, and what floats over them. */
const Shell = () => {
  const stack = useRouter((s) => s.stack);
  const top = stack[stack.length - 1];
  const hintsOn = useSettings((s) => s.hints);
  const hasAudio = useAudio((s) => s.queue.length > 0);

  useLayoutEffect(() => {
    focus.enterScreen(top.uid);
  }, [top.uid]);

  const Screen = SCREENS[top.screen];
  const showNav = WITH_NAV.has(top.screen);
  const fullscreen = top.screen === 'player' || top.screen === 'nowPlaying';
  return (
    <>
      <LiveSession top={top}>
        <Screen key={top.uid} params={top.params as never} screen={top.screen as never} uid={top.uid} />
      </LiveSession>
      {showNav ? <TopBar /> : null}
      {hasAudio && !fullscreen ? <MiniPlayer /> : null}
      <Toast />
      <Hints hidden={!hintsOn} fallback={[['OK', 'Select'], ['Back', top.screen === 'home' ? 'Menu' : 'Back']]} />
    </>
  );
};

/** Before the app: connecting, first-run setup, signing in, choosing a profile. */
const Gate = ({ children, id }: { children: ReactNode; id: string }) => {
  useLayoutEffect(() => { focus.enterScreen(id); }, [id]);
  return <>{children}</>;
};

export const App = () => {
  const status = useSession((s) => s.status);
  const picked = useSession((s) => s.picked);
  const error = useSession((s) => s.error);

  useEffect(() => {
    platform.init();
    inputStart();
    setDefaultHandler(defaultAction);
    void useSession.getState().hydrate();
  }, []);

  let body: ReactNode;
  if (status === 'loading') body = <Loading />;
  else if (status === 'offline' || status === 'setup') {
    body = (
      <Gate id={`gate-${status}`}>
        <div className="loading" style={{ flexDirection: 'column', gap: 28, textAlign: 'center' }}>
          <img src={`${import.meta.env.BASE_URL}kage-logo.png`} alt="Kage" style={{ height: 56, width: 'auto', marginBottom: 24 }} />
          <div style={{ fontSize: 30, color: 'var(--tx2)', maxWidth: 1000 }}>
            {status === 'setup' ? 'This server isn’t set up yet. Open Kage on a computer to create the first account.' : error || 'Could not reach the server.'}
          </div>
          <Btn k="gate-retry" auto onOk={() => { useSession.setState({ status: 'loading' }); void useSession.getState().hydrate(); }}>Try again</Btn>
        </div>
      </Gate>
    );
  } else if (status === 'signedOut') body = <Gate id="signin"><SignInScreen params={undefined as never} screen={'profiles' as never} uid="signin" /></Gate>;
  else if (!picked) body = <Gate id="pick-profile"><ProfilesScreen params={undefined as never} screen={'profiles' as never} uid="pick-profile" /></Gate>;
  else body = <Shell />;

  return (
    <Stage>
      {body}
      <QuickMenu />
      <SettingsPanel />
    </Stage>
  );
};

// Screens use this to run the same action the remote would (e.g. a Back button on screen).
export const runAction = dispatch;
