import { create } from 'zustand';
import { focus } from '../nav/focus';

/**
 * Screens and their parameters. Roots are the top bar's tabs (going to one clears the stack);
 * everything else is pushed and Back pops it.
 */
export interface IScreens {
  home: undefined;
  movies: undefined;
  tv: undefined;
  live: { focusKey?: string } | undefined;
  music: undefined;
  audio: undefined;
  search: undefined;
  recordings: undefined;
  profiles: undefined;
  movie: { id: string };
  show: { id: string; season?: number };
  person: { tmdbId?: number | null; name: string };
  album: { id: string };
  playlist: { id: string };
  artist: { id: string };
  audioCollection: { id: string };
  nowPlaying: undefined;
  /** Video: a library file (movie, episode, recording) or a live channel. */
  player: IPlayerParams;
}

export type IPlayerParams =
  | { kind: 'file'; fileId: string; itemKind: 'movie' | 'episode' | 'recording'; itemId: string; title: string; subtitle?: string; start?: number }
  | { kind: 'live'; channelId: string };

export type ScreenName = keyof IScreens;

export interface IRoute<S extends ScreenName = ScreenName> {
  /** Unique per visit: focus memory and scroll positions belong to it. */
  uid: string;
  screen: S;
  params: IScreens[S];
}

export const ROOTS: ScreenName[] = ['home', 'movies', 'tv', 'live', 'music', 'audio', 'search'];
/** The top bar's tabs, left to right ([ / ] and the bumpers cycle these). */
export const TABS: Array<[ScreenName, string]> = [['home', 'Home'], ['movies', 'Movies'], ['tv', 'TV'], ['live', 'Live'], ['music', 'Music'], ['audio', 'Audio']];
/** A title, person or music / audio collection: going from one to another replaces it (see go). */
const DETAILS = new Set<ScreenName>(['movie', 'show', 'person', 'album', 'playlist', 'artist', 'audioCollection']);
/** Screens drawn under the top bar. */
export const WITH_NAV = new Set<ScreenName>([...ROOTS, 'recordings']);

let seq = 0;
const route = <S extends ScreenName>(screen: S, params: IScreens[S]): IRoute => ({
  uid: ROOTS.includes(screen) ? screen : `${screen}#${(seq += 1)}`,
  screen,
  params,
});

interface IRouterState {
  stack: IRoute[];
  /** The highlighted top-bar tab (a pushed screen keeps its root's tab). */
  tab: ScreenName;
  go: <S extends ScreenName>(screen: S, params?: IScreens[S]) => void;
  /** Replace the current screen (player → next episode). */
  replace: <S extends ScreenName>(screen: S, params: IScreens[S]) => void;
  /** Pop one screen; false when already at a root. */
  pop: () => boolean;
}

export const useRouter = create<IRouterState>((set, get) => ({
  stack: [route('home', undefined)],
  tab: 'home',
  go: (screen, params) => {
    const { stack } = get();
    const next = route(screen, params as IScreens[typeof screen]);
    if (ROOTS.includes(screen)) {
      set({ stack: [next], tab: screen });
      return;
    }
    // Now playing is one screen: going there again doesn't stack it.
    const top = stack[stack.length - 1];
    if (top.screen === screen && screen === 'nowPlaying') return;
    // Detail pages are one level (as on Netflix or Google TV): a related title, an actor or an album
    // from a detail page takes its place, so one Back returns to the list you started from however
    // far you wandered. The player still stacks on top of a detail page.
    if (DETAILS.has(screen) && DETAILS.has(top.screen)) {
      focus.forget(top.uid);
      set({ stack: [...stack.slice(0, -1), next] });
      return;
    }
    set({ stack: [...stack, next] });
  },
  replace: (screen, params) => {
    const { stack } = get();
    set({ stack: [...stack.slice(0, -1), route(screen, params)] });
  },
  pop: () => {
    const { stack } = get();
    if (stack.length <= 1) return false;
    const gone = stack[stack.length - 1];
    focus.forget(gone.uid);
    set({ stack: stack.slice(0, -1) });
    return true;
  },
}));

export const currentRoute = () => {
  const { stack } = useRouter.getState();
  return stack[stack.length - 1];
};

export const go: IRouterState['go'] = (screen, params) => useRouter.getState().go(screen, params);
