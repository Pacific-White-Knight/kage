import { router } from 'expo-router';

export type TabKey = 'home' | 'movies' | 'tv' | 'live' | 'search' | 'downloads';

export const TAB_PATHS: Record<TabKey, '/' | '/movies' | '/tv' | '/live' | '/search' | '/downloads'> = {
  home: '/', movies: '/movies', tv: '/tv', live: '/live', search: '/search', downloads: '/downloads',
};

/** The tab a pathname is the root of, or null (detail pages, the player). */
export const tabOfPath = (pathname: string): TabKey | null => {
  const hit = (Object.keys(TAB_PATHS) as TabKey[]).find((key) => TAB_PATHS[key] === pathname);
  return hit ?? null;
};

/** The design's tab press: close any detail pages, then show that tab's root. */
export const tabGo = (tab: TabKey) => {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(TAB_PATHS[tab]);
};
