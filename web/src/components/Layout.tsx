import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { appScrollEl, appScrollTop } from '../lib/app-scroll';
import { useMusic } from '../store/music';
import { useSpoken } from '../store/spoken';
import { AudioSessionButton } from './AudioSessionButton';
import { ClipboardGrabber } from './ClipboardGrabber';
import { GlobalSearch } from './GlobalSearch';
import { VideoPlayerPage } from '../pages/VideoPlayerPage';
import { useVideoDock } from '../store/video-dock';
import { MusicPlayer } from './MusicPlayer';
import { SpokenPlayer } from './SpokenPlayer';
import { TaskStatus } from './TaskStatus';
import { WhatsNew } from './ReleaseNotes';
import { UserMenu } from './UserMenu';
import { WindowControls } from './WindowControls';

/** Scroll position of each history entry (location.key), for Back / Forward. */
const scrollPositions = new Map<string, number>();
let scrollRestoring = false;

/**
 * Scrolls the app back to `target` once the page is tall enough: library pages load their
 * lists after the route renders, so this keeps trying for a few seconds (and a few frames
 * more once there, while the grid measures its rows). Any wheel, key or click hands control
 * back to the user. Returns a cancel function.
 */
const scrollRestore = (target: number) => {
  const el = appScrollEl();
  if (!el) return undefined;
  let frame = 0;
  let settled = 0;
  let raf = 0;
  const stop = () => {
    scrollRestoring = false;
    window.cancelAnimationFrame(raf);
    el.removeEventListener('wheel', stop);
    el.removeEventListener('pointerdown', stop);
    window.removeEventListener('keydown', stop);
  };
  el.addEventListener('wheel', stop, { passive: true });
  el.addEventListener('pointerdown', stop);
  window.addEventListener('keydown', stop);
  scrollRestoring = true;
  const tick = () => {
    el.scrollTop = target;
    settled = Math.abs(el.scrollTop - target) < 2 ? settled + 1 : 0;
    frame += 1;
    if (settled >= 20 || frame >= 240) {
      stop();
      return;
    }
    raf = window.requestAnimationFrame(tick);
  };
  tick();
  return stop;
};

const navClass = ({ isActive }: { isActive: boolean }) => [
  'whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-medium',
  isActive ? 'bg-surface-2 text-text-1' : 'text-text-2 hover:bg-surface-1 hover:text-text-1',
].join(' ');

export const Layout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const desktop = Boolean(window.mediaNinja);
  const playing = location.pathname.startsWith('/play/');
  // The video player lives here, not in the /play route, so it keeps playing in the dock while
  // the user looks around (store/video-dock).
  const videoFileId = useVideoDock((s) => s.fileId);
  const videoStart = useVideoDock((s) => s.startSeconds);
  const videoMini = useVideoDock((s) => s.mode === 'mini');
  // Home and detail pages (a movie, show or album) scroll without a visible scrollbar.
  const barHidden = location.pathname === '/'
    || /^\/(movies|tv)\/[^/]+$/.test(location.pathname)
    || /^\/music\/albums\/[^/]+$/.test(location.pathname)
    || /^\/audio\/[^/]+$/.test(location.pathname);
  // Pages that fill the window and scroll inside themselves (the Live TV guide).
  const fill = location.pathname === '/live';
  const musicBarOn = useMusic((s) => Boolean(s.queue[s.index]) && !s.ended && !s.barClosed);
  const spokenBarOn = useSpoken((s) => Boolean(s.collection));
  const barOn = musicBarOn || spokenBarOn;
  const ownsSlash = location.pathname === '/search';
  const navType = useNavigationType();
  const [hist, setHist] = useState({ keys: [location.key], index: 0 });
  const canBack = hist.index > 0;
  const canForward = hist.index < hist.keys.length - 1;

  // Back / Forward (including mouse buttons) skip the player: it isn't a page to return to.
  // Landing on it by history keeps going the same way, or turns round at the end of history.
  const histAt = hist.keys.indexOf(location.key);
  const skipStep = playing && navType === 'POP' && histAt >= 0 && histAt !== hist.index
    ? (histAt < hist.index ? (histAt > 0 ? -1 : 1) : (histAt < hist.keys.length - 1 ? 1 : -1))
    : 0;
  useEffect(() => {
    if (skipStep) navigate(skipStep);
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember each history entry's scroll position (layout effect: the listener must be gone
  // before the next page's content clamps the scroll), and restore it on Back / Forward.
  useLayoutEffect(() => {
    const el = appScrollEl();
    if (!el) return undefined;
    const key = location.key;
    const onScroll = () => {
      if (!scrollRestoring) scrollPositions.set(key, el.scrollTop);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [location.key, playing]);

  const lastPath = useRef(location.pathname);
  useLayoutEffect(() => {
    const pathChanged = lastPath.current !== location.pathname;
    lastPath.current = location.pathname;
    const target = navType === 'POP' ? scrollPositions.get(location.key) : undefined;
    if (!target) {
      if (pathChanged) appScrollTop();
      return undefined;
    }
    return scrollRestore(target);
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (playing) {
      useMusic.getState().setPlaying(false);
      useSpoken.getState().setPlaying(false);
    }
  }, [playing]);
  useEffect(() => {
    void useMusic.getState().hydrateLikes();
    void useMusic.getState().hydrateRatings();
  }, []);

  useEffect(() => {
    setHist((prev) => {
      const at = prev.keys.indexOf(location.key);
      if (at >= 0) return { keys: prev.keys, index: at };
      const keys = [...prev.keys.slice(0, prev.index + 1), location.key];
      return { keys, index: keys.length - 1 };
    });
  }, [location.key]);

  const chrome = desktop ? (
    <div className="mn-app-chrome flex h-[100dvh] flex-col overflow-hidden bg-bg">
      <header className="mn-drag relative z-40 shrink-0 select-none border-b border-surface-2 bg-bg">
        <div className="flex h-16 items-center gap-5 pl-4">
          <div className="flex shrink-0 gap-0.5">
            <button
              type="button"
              title="Back"
              disabled={!canBack}
              className={`flex h-8 w-8 items-center justify-center rounded-md text-base ${canBack ? 'text-text-2 hover:bg-surface-2 hover:text-text-1' : 'text-[#4A4943]'}`}
              onClick={() => navigate(-1)}
            >
              ‹
            </button>
            <button
              type="button"
              title="Forward"
              disabled={!canForward}
              className={`flex h-8 w-8 items-center justify-center rounded-md text-base ${canForward ? 'text-text-2 hover:bg-surface-2 hover:text-text-1' : 'text-[#4A4943]'}`}
              onClick={() => navigate(1)}
            >
              ›
            </button>
          </div>
          <Link to="/" className="flex shrink-0 items-center" aria-label="MediaNinja home">
            <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="mt-0.5 block h-8 w-auto" />
          </Link>
          <nav className="flex shrink-0 items-center gap-1">
            <NavLink to="/" className={navClass} end>Home</NavLink>
            <NavLink to="/movies" className={navClass}>Movies</NavLink>
            <NavLink to="/tv" className={navClass}>TV</NavLink>
            <NavLink to="/live" className={navClass}>Live</NavLink>
            <NavLink to="/music" className={navClass}>Music</NavLink>
            <NavLink to="/audio" className={navClass}>Audio</NavLink>
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-4">
            <GlobalSearch compact slashShortcut={!ownsSlash} />
            <AudioSessionButton />
            <TaskStatus />
            <UserMenu />
          </div>
          <WindowControls />
        </div>
        <div className="header-load-bar" aria-hidden="true">
          <div className="header-load-bar-run" />
        </div>
      </header>
      {/* Pages scroll here, under the header (so the scrollbar starts below it). Sticky bars
          inside use --mn-header-h as their offset, which is 0 in this container. */}
      <div
        data-app-scroll="1"
        className={`relative min-h-0 flex-1 ${fill ? `flex flex-col overflow-hidden ${barOn ? 'pb-32' : ''}` : `overflow-y-auto overflow-x-hidden ${barOn ? 'pb-32' : 'pb-16'}`} ${barHidden ? 'app-scroll-bare' : ''}`}
        style={{ ['--mn-header-h' as string]: '0px' }}
      >
        <Outlet />
      </div>
      <MusicPlayer />
      <SpokenPlayer />
    </div>
  ) : (
    <div className="mn-app-chrome flex h-[100dvh] flex-col overflow-hidden bg-bg">
      <header className="relative z-40 shrink-0 border-b border-surface-2 bg-bg">
        <div className="flex h-16 items-center gap-8 px-10">
          <Link to="/" className="flex shrink-0 items-center" aria-label="MediaNinja home">
            <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="block h-9 w-auto" />
          </Link>
          <nav className="flex shrink-0 items-center gap-1">
            <NavLink to="/" className={navClass} end>Home</NavLink>
            <NavLink to="/movies" className={navClass}>Movies</NavLink>
            <NavLink to="/tv" className={navClass}>TV</NavLink>
            <NavLink to="/live" className={navClass}>Live</NavLink>
            <NavLink to="/music" className={navClass}>Music</NavLink>
            <NavLink to="/audio" className={navClass}>Audio</NavLink>
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-3">
            <GlobalSearch slashShortcut={!ownsSlash} />
            <AudioSessionButton />
            <TaskStatus />
            <UserMenu />
          </div>
        </div>
        <div className="header-load-bar" aria-hidden="true">
          <div className="header-load-bar-run" />
        </div>
      </header>
      {/* Pages scroll here, under the header (so the scrollbar starts below it). Sticky bars
          inside use --mn-header-h as their offset, which is 0 in this container. */}
      <div
        data-app-scroll="1"
        className={`relative min-h-0 flex-1 ${fill ? `flex flex-col overflow-hidden ${barOn ? 'pb-32' : ''}` : `overflow-y-auto overflow-x-hidden ${barOn ? 'pb-32' : 'pb-16'}`} ${barHidden ? 'app-scroll-bare' : ''}`}
        style={{ ['--mn-header-h' as string]: '0px' }}
      >
        <Outlet />
      </div>
      <MusicPlayer />
      <SpokenPlayer />
    </div>
  );

  return (
    <>
      {/* On /play the player draws its own window buttons (VideoPlayerPage), so its menus can
          open over them. */}
      {playing ? (skipStep ? null : <Outlet />) : chrome}
      {videoFileId ? <VideoPlayerPage fileId={videoFileId} startSeconds={videoStart} mini={videoMini} /> : null}
      <ClipboardGrabber />
      {playing || videoFileId ? null : <WhatsNew />}
    </>
  );
};
