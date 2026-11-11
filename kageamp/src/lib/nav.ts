import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';

import { SourceNav } from '@/lib/player';
import { TabKey, useUi } from '@/lib/ui';

const TAB_PATHS = {
  home: '/',
  library: '/library',
  search: '/search',
  downloads: '/downloads',
} as const;

/**
 * One navigation stack, like the design: a tab root at the bottom, album/artist/playlist pages
 * pushed on top. Switching tabs clears the stack; opening a page closes Now Playing and sheets.
 */
export const useNav = () => {
  const router = useRouter();
  const { setTab, setNowPlaying, closeSheet } = useUi();

  const leaveOverlays = useCallback(() => {
    closeSheet();
    setNowPlaying(false);
  }, [closeSheet, setNowPlaying]);

  const goTab = useCallback((tab: TabKey) => {
    leaveOverlays();
    setTab(tab);
    if (router.canDismiss()) router.dismissAll();
    router.replace(TAB_PATHS[tab]);
  }, [router, setTab, leaveOverlays]);

  const openAlbum = useCallback((id: string) => {
    leaveOverlays();
    router.push({ pathname: '/album/[id]', params: { id } });
  }, [router, leaveOverlays]);

  const openArtist = useCallback((id: string) => {
    leaveOverlays();
    router.push({ pathname: '/artist/[id]', params: { id } });
  }, [router, leaveOverlays]);

  const openPlaylist = useCallback((id: string) => {
    leaveOverlays();
    router.push({ pathname: '/playlist/[id]', params: { id } });
  }, [router, leaveOverlays]);

  const openAudio = useCallback((id: string) => {
    leaveOverlays();
    router.push({ pathname: '/audio/[id]', params: { id } });
  }, [router, leaveOverlays]);

  const openSource = useCallback((nav: SourceNav) => {
    if (nav.type === 'audio') openAudio(nav.id);
    else if (nav.type === 'album') openAlbum(nav.id);
    else if (nav.type === 'artist') openArtist(nav.id);
    else if (nav.type === 'playlist') openPlaylist(nav.id);
    else goTab('downloads');
  }, [openAlbum, openArtist, openPlaylist, openAudio, goTab]);

  return useMemo(
    () => ({ goTab, openAlbum, openArtist, openPlaylist, openAudio, openSource, back: () => router.back() }),
    [goTab, openAlbum, openArtist, openPlaylist, openAudio, openSource, router],
  );
};
