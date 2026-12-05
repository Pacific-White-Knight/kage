import { create } from 'zustand';
import { currentRoute, go, IRoute, ScreenName, useRouter } from '../app/router';
import { useSession } from '../app/session';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { platform } from '../platform';
import { useAudio } from '../player/audio';
import { ActionRow, Sheet, useHints } from './overlays';
import { settingsOpen } from './SettingsPanel';

/**
 * The quick menu (as on Steam Big Picture or a console): Start on a gamepad, the Menu key or M on
 * a keyboard, or Back from Home's top bar. Everything you might want from anywhere, including the
 * way out of Big Picture, so leaving is a choice and never a stray Back.
 */
const useQuickMenu = create<{ open: boolean }>(() => ({ open: false }));

export const quickMenuToggle = () => useQuickMenu.setState((s) => ({ open: !s.open }));
const close = () => useQuickMenu.setState({ open: false });
export const quickMenuClose = close;

/**
 * A screen opened from the menu (Settings, Search…) and where you were before it: Back there goes
 * back to that place with the menu open again. Forgotten as soon as you go anywhere else.
 */
let returnTo: { uid: string; stack: IRoute[]; tab: ScreenName } | null = null;
useRouter.subscribe((s) => {
  if (returnTo && s.stack[s.stack.length - 1]?.uid !== returnTo.uid) returnTo = null;
});

/** Back on a screen the menu opened: back where you were, menu open. False when it doesn't apply. */
export const quickMenuReturn = () => {
  if (!returnTo || currentRoute().uid !== returnTo.uid) return false;
  const { stack, tab } = returnTo;
  returnTo = null;
  useRouter.setState({ stack, tab });
  useQuickMenu.setState({ open: true });
  return true;
};

/** Close the menu and open `screen`, remembering where you were for Back. */
const open = (screen: ScreenName) => () => {
  const before = useRouter.getState();
  close();
  go(screen);
  const uid = currentRoute().uid;
  returnTo = uid !== before.stack[before.stack.length - 1].uid ? { uid, stack: before.stack, tab: before.tab } : null;
};

export const QuickMenu = () => {
  const open = useQuickMenu((s) => s.open);
  return open ? <QuickMenuSheet /> : null;
};

interface IRow { key: string; label: string; note?: string; run: () => void }

const QuickMenuSheet = () => {
  // Signed in and past the profile picker: the app's screens are there to go to.
  const user = useSession((s) => (s.status === 'signedIn' && s.picked ? s.user : null));
  const playing = useAudio((s) => s.queue[s.index]);
  useHints([['OK', 'Select'], ['Back', 'Close']]);
  // Every button is the menu's while it's open: the screen under it (a playing video) mustn't seek
  // or pause behind it. Back or the menu button again closes it.
  useAction((action) => {
    switch (action) {
      case 'up': case 'down': case 'left': case 'right': focus.move(action); return true;
      case 'ok': focus.activate(); return true;
      case 'back': case 'menu': close(); return true;
      default: return true;
    }
  });

  const then = (fn: () => void) => () => {
    close();
    fn();
  };
  const screen = user ? currentRoute().screen : null;
  const rows: IRow[] = [
    { key: 'resume', label: 'Resume', run: close },
    ...(user && playing && screen !== 'nowPlaying' ? [{ key: 'now', label: 'Now playing', note: playing.title, run: open('nowPlaying') }] : []),
    ...(user && screen !== 'search' ? [{ key: 'search', label: 'Search', run: open('search') }] : []),
    // Over the menu: Back closes Settings and you're in the menu again.
    ...(user ? [{ key: 'settings', label: 'Settings', run: settingsOpen }] : []),
    ...(user ? [{ key: 'profile', label: 'Switch profile', note: user.username, run: open('profiles') }] : []),
    ...(platform.toggleFullscreen ? [{ key: 'fullscreen', label: 'Fullscreen', run: then(platform.toggleFullscreen) }] : []),
    ...(platform.exit ? [{ key: 'exit', label: platform.exitLabel || 'Exit', run: then(platform.exit) }] : []),
  ];

  return (
    <Sheet onClose={close} width={640}>
      <h2 className="display" style={{ margin: '0 0 8px', fontSize: 44 }}>Menu</h2>
      {rows.map((r, i) => <ActionRow key={r.key} k={`qm-${r.key}`} auto={i === 0} label={r.label} note={r.note} onOk={r.run} />)}
    </Sheet>
  );
};
