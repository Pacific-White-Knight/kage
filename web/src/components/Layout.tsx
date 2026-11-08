import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useMusic } from '../store/music';
import { AudioSessionButton } from './AudioSessionButton';
import { ClipboardGrabber } from './ClipboardGrabber';
import { GlobalSearch } from './GlobalSearch';
import { MusicPlayer } from './MusicPlayer';
import { ScanStatus } from './ScanStatus';
import { UserMenu } from './UserMenu';
import { WindowControls } from './WindowControls';

const navClass = ({ isActive }: { isActive: boolean }) => [
  'whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium',
  isActive ? 'bg-surface-2 text-text-1' : 'text-text-2 hover:bg-surface-1 hover:text-text-1',
].join(' ');

const webNavClass = ({ isActive }: { isActive: boolean }) => [
  'whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-medium',
  isActive ? 'bg-surface-2 text-text-1' : 'text-text-2 hover:bg-surface-1 hover:text-text-1',
].join(' ');

export const Layout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const desktop = Boolean(window.mediaNinja);
  const admin = useAuth((s) => s.user?.role === 'admin');
  const playing = location.pathname.startsWith('/play/');
  const barOn = useMusic((s) => Boolean(s.queue[s.index]) && !s.ended && !s.barClosed);
  const ownsSlash = location.pathname === '/movies' || location.pathname === '/tv' || location.pathname === '/music' || location.pathname === '/search';
  const [hist, setHist] = useState({ keys: [location.key], index: 0 });
  const canBack = hist.index > 0;
  const canForward = hist.index < hist.keys.length - 1;

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    if (playing) useMusic.getState().setPlaying(false);
  }, [playing]);
  useEffect(() => { void useMusic.getState().hydrateLikes(); }, []);

  useEffect(() => {
    setHist((prev) => {
      const at = prev.keys.indexOf(location.key);
      if (at >= 0) return { keys: prev.keys, index: at };
      const keys = [...prev.keys.slice(0, prev.index + 1), location.key];
      return { keys, index: keys.length - 1 };
    });
  }, [location.key]);

  const chrome = desktop ? (
    <div className={`min-h-screen bg-bg ${barOn ? 'pb-32' : 'pb-16'}`}>
      <header className="mn-drag sticky top-0 z-40 select-none border-b border-surface-2 bg-bg">
        <div className="flex h-12 items-center gap-5 pl-4">
          <div className="flex shrink-0 items-center gap-3.5">
            <div className="flex shrink-0 gap-0.5">
              <button
                type="button"
                title="Back"
                disabled={!canBack}
                className={`flex h-7 w-7 items-center justify-center rounded-md text-sm ${canBack ? 'text-text-2 hover:bg-surface-2 hover:text-text-1' : 'text-[#4A4943]'}`}
                onClick={() => navigate(-1)}
              >
                ‹
              </button>
              <button
                type="button"
                title="Forward"
                disabled={!canForward}
                className={`flex h-7 w-7 items-center justify-center rounded-md text-sm ${canForward ? 'text-text-2 hover:bg-surface-2 hover:text-text-1' : 'text-[#4A4943]'}`}
                onClick={() => navigate(1)}
              >
                ›
              </button>
            </div>
            <Link to="/" className="flex shrink-0 items-center" aria-label="MediaNinja home">
              <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="mt-0.5 block h-6 w-auto" />
            </Link>
          </div>
          <nav className="flex shrink-0 items-center gap-0.5">
            <NavLink to="/" className={navClass} end>Home</NavLink>
            <NavLink to="/movies" className={navClass}>Movies</NavLink>
            <NavLink to="/tv" className={navClass}>TV</NavLink>
            <NavLink to="/music" className={navClass}>Music</NavLink>
            {admin ? <NavLink to="/downloads" className={navClass}>Downloads</NavLink> : null}
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
            <GlobalSearch compact slashShortcut={!ownsSlash} />
            <AudioSessionButton />
            <ScanStatus />
            <UserMenu />
            <WindowControls />
          </div>
        </div>
        <div className="header-load-bar" aria-hidden="true">
          <div className="header-load-bar-run" />
        </div>
      </header>
      <Outlet />
      <MusicPlayer />
    </div>
  ) : (
    <div className={`min-h-screen bg-bg ${barOn ? 'pb-32' : 'pb-16'}`}>
      <header className="sticky top-0 z-40 border-b border-surface-2 bg-[#0B0B0Dee] backdrop-blur-[12px]">
        <div className="flex h-16 items-center gap-8 px-10">
          <Link to="/" className="flex shrink-0 items-center" aria-label="MediaNinja home">
            <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="block h-9 w-auto" />
          </Link>
          <nav className="flex shrink-0 items-center gap-1">
            <NavLink to="/" className={webNavClass} end>Home</NavLink>
            <NavLink to="/movies" className={webNavClass}>Movies</NavLink>
            <NavLink to="/tv" className={webNavClass}>TV</NavLink>
            <NavLink to="/music" className={webNavClass}>Music</NavLink>
            {admin ? <NavLink to="/downloads" className={webNavClass}>Downloads</NavLink> : null}
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-3">
            <GlobalSearch slashShortcut={!ownsSlash} />
            <AudioSessionButton />
            <ScanStatus />
            <UserMenu />
          </div>
        </div>
        <div className="header-load-bar" aria-hidden="true">
          <div className="header-load-bar-run" />
        </div>
      </header>
      <Outlet />
      <MusicPlayer />
    </div>
  );

  return (
    <>
      {playing ? <WindowControls floating /> : null}
      {playing ? <Outlet /> : chrome}
      <ClipboardGrabber />
    </>
  );
};
