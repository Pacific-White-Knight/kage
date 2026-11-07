import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { avatarColor, avatarOn } from '../lib/format';
import { useAuth } from '../store/auth';
import { Menu } from './Menu';
import { MusicPlayer } from './MusicPlayer';
import { WindowControls } from './WindowControls';

const navClass = ({ isActive }: { isActive: boolean }) => [
  'whitespace-nowrap rounded-full px-3.5 py-2 text-sm',
  isActive ? 'bg-surface-2 font-medium text-text-1' : 'text-text-2 hover:bg-surface-1 hover:text-text-1',
].join(' ');

export const Layout = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const admin = user?.role === 'admin';
  const playing = location.pathname.startsWith('/play/');
  const ownsSlash = location.pathname === '/movies' || location.pathname === '/tv' || location.pathname === '/search';
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const letter = (user?.username || 'M').slice(0, 1).toUpperCase();
  const color = avatarColor(user?.username || 'M');
  const closeMenu = useCallback(() => setMenu(false), []);

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || ownsSlash) return;
      const tag = (event.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ownsSlash]);

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    const next = q.trim();
    if (!next) {
      navigate('/search');
      return;
    }
    navigate(`/search?q=${encodeURIComponent(next)}`);
  };

  const chrome = (
    <div className="min-h-screen bg-bg pb-28">
      <header className="mn-drag sticky top-0 z-10 border-b border-surface-2 bg-[#0B0B0Dee] backdrop-blur-[12px]">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-8 pl-10 pr-[118px]">
          <Link to="/" className="flex shrink-0 items-center" aria-label="MediaNinja home">
            <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="block h-9 w-auto" />
          </Link>
          <nav className="flex shrink-0 items-center gap-1">
            <NavLink to="/" className={navClass} end>Home</NavLink>
            <NavLink to="/movies" className={navClass}>Movies</NavLink>
            <NavLink to="/tv" className={navClass}>TV</NavLink>
            <NavLink to="/music" className={navClass}>Music</NavLink>
            <NavLink to="/history" className={navClass}>History</NavLink>
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-3">
            <form
              onSubmit={onSearch}
              className="flex h-9 min-w-[44px] max-w-[260px] flex-[0_1_260px] items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-3 text-[13px] text-text-3 focus-within:border-accent"
            >
              <span>⌕</span>
              <input
                ref={searchRef}
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder={ownsSlash ? 'Search everything' : 'Search'}
                className="min-w-0 flex-1 bg-transparent text-text-1 outline-none placeholder:text-text-3"
              />
              {ownsSlash ? null : (
                <span className="rounded border border-line px-1.5 py-px font-mono text-[11px]">/</span>
              )}
            </form>
            {admin ? (
              <Link
                to="/settings"
                title="Settings"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[17px] hover:bg-surface-3"
                style={{ color: '#F2F0EB' }}
              >
                ⚙
              </Link>
            ) : null}
            <Menu open={menu} onClose={closeMenu}>
              <button
                type="button"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                style={{ background: color, color: avatarOn(color) }}
                onClick={() => setMenu((open) => !open)}
                aria-label="Account menu"
              >
                {letter}
              </button>
              {menu ? (
                <div className="absolute right-0 top-11 z-20 w-52 rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                  <div className="px-2.5 py-2 font-mono text-[11px] text-text-3">{user?.username}</div>
                  {admin ? (
                    <button type="button" className="flex h-9 w-full items-center rounded-md px-2.5 text-sm text-text-1 hover:bg-surface-3" onClick={() => { setMenu(false); navigate('/settings'); }}>
                      Settings
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="flex h-9 w-full items-center rounded-md px-2.5 text-sm text-text-2 hover:bg-surface-3 hover:text-text-1"
                    onClick={() => { setMenu(false); void logout(); }}
                  >
                    Sign out
                  </button>
                </div>
              ) : null}
            </Menu>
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
      <WindowControls />
      {playing ? <Outlet /> : chrome}
    </>
  );
};
