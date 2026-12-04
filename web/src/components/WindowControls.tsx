import { ReactNode, useEffect, useState } from 'react';

// Frameless desktop windows (Electron, Qt): maximised = the window fills the screen's work area.
// Read from the page itself, so neither shell needs an extra "is maximised" call.
const maximizedNow = () => window.outerWidth >= window.screen.availWidth - 1
  && window.outerHeight >= window.screen.availHeight - 1;

const useMaximized = () => {
  const [maximized, setMaximized] = useState(maximizedNow);
  useEffect(() => {
    const update = () => setMaximized(maximizedNow());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return maximized;
};

// The player's fullscreen is element fullscreen (the shells follow it with the window), and a
// fullscreen window has no minimise / maximise / close.
const useFullscreen = () => {
  const [fullscreen, setFullscreen] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  return fullscreen;
};

const Btn = ({
  title,
  danger,
  overVideo,
  onClick,
  children,
}: {
  title: string;
  danger?: boolean;
  overVideo?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={title}
    className={`flex h-full w-[52px] items-center justify-center ${overVideo ? 'text-[#D6D3CC]' : 'text-text-2'} ${danger
      ? 'hover:bg-[#C42B1C] hover:text-white'
      : 'hover:bg-surface-2 hover:text-text-1'}`}
    onClick={onClick}
  >
    {children}
  </button>
);

/**
 * Minimise / maximise / close for the frameless desktop windows, sized for the 64px top bar.
 * `overVideo`: the video player's bar, lighter icons and divider so they read over the picture;
 * `floating`: pinned to the window's top-right corner.
 */
export const WindowControls = ({ floating = false, overVideo = false }: { floating?: boolean; overVideo?: boolean }) => {
  const api = window.mediaNinja?.window;
  const maximized = useMaximized();
  const fullscreen = useFullscreen();
  if (!api || fullscreen) return null;
  const place = floating
    ? 'fixed right-0 top-0 z-[60] h-16'
    : `ml-1 shrink-0 border-l pl-3 ${overVideo ? 'border-white/[0.12]' : 'border-surface-2'}`;
  return (
    <div className={`mn-no-drag flex self-stretch ${place}`}>
      <Btn overVideo={overVideo} title="Minimise" onClick={() => { void api.minimize(); }}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>
      </Btn>
      <Btn overVideo={overVideo} title={maximized ? 'Restore' : 'Maximise'} onClick={() => { void api.maximize(); }}>
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor" strokeWidth="1" />
            <rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" /></svg>
        )}
      </Btn>
      <Btn overVideo={overVideo} title="Close" danger onClick={() => { void api.close(); }}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" /></svg>
      </Btn>
    </div>
  );
};
