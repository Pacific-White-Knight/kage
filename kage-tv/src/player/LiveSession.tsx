import type { ILiveTvChannel } from '@media-ninja/shared';
import { createContext, ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { create } from 'zustand';
import { IRoute } from '../app/router';
import { api } from '../app/session';
import { useQuery } from '../lib/query';
import { platform } from '../platform';
import { ILiveController, setLastTuned, useBrowserLive, useNativeLive } from './live';

/**
 * The live channel playing, kept while you move between the full-screen player and the guide, where
 * it carries on in the preview tile (as a TV's guide does). It stops when you leave Live.
 *
 * In a browser the one <video> moves between full screen and the tile. In the desktop app mpv
 * draws under the page: full screen, or docked to the tile (mpv's margins), with the page painted
 * everywhere but the tile.
 */

/** The channel being played (null: nothing). Set by the player; changed by channel up / down. */
export const useLiveTune = create<{ id: string | null }>(() => ({ id: null }));
export const liveTune = (id: string | null) => {
  useLiveTune.setState({ id });
  if (id) setLastTuned(id);
};

interface ILiveSession {
  channelId: string | null;
  channel: ILiveTvChannel | undefined;
  channelsLoading: boolean;
  channelsError: string;
  reloadChannels: () => void;
  ctl: ILiveController;
  /** The guide's preview tile registers here; the video docks into it. */
  dockRef: (el: HTMLElement | null) => void;
}

const Ctx = createContext<ILiveSession | null>(null);

export const useLiveSession = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('useLiveSession outside LiveSession');
  return s;
};

/** Where the tile is: in stage pixels (for the <video>) and as shares of the window (mpv margins). */
interface IDock {
  stage: { left: number; top: number; width: number; height: number };
  margins: { left: number; top: number; right: number; bottom: number };
}

const measure = (el: HTMLElement): IDock | null => {
  const stage = el.closest<HTMLElement>('.stage');
  if (!stage) return null;
  const r = el.getBoundingClientRect();
  const s = stage.getBoundingClientRect();
  const scale = s.width / (stage.offsetWidth || 1);
  if (!r.width || !scale) return null;
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  return {
    stage: { left: (r.left - s.left) / scale, top: (r.top - s.top) / scale, width: r.width / scale, height: r.height / scale },
    margins: { left: r.left / w, top: r.top / h, right: 1 - r.right / w, bottom: 1 - r.bottom / h },
  };
};

const isLiveRoute = (route: IRoute) => route.screen === 'live' || (route.screen === 'player' && (route.params as { kind?: string } | undefined)?.kind === 'live');

export const LiveSession = ({ top, children }: { top: IRoute; children: ReactNode }) => {
  const np = platform.nativePlayer;
  const id = useLiveTune((s) => s.id);
  const live = isLiveRoute(top);
  const full = top.screen === 'player';
  // Docking needs a desktop app new enough to have it; older ones stop when you leave the player.
  const canDock = !np || Boolean(np.setDock);
  const channelId = live && (full || canDock) ? id : null;

  // Leaving Live ends the session.
  useEffect(() => {
    if (!live && id) liveTune(null);
  }, [live, id]);

  const channels = useQuery('live:channels', () => api.liveChannels(), { staleMs: 60_000 });
  const channel = channels.data?.channels.find((c) => c.id === channelId);
  const kind = channel?.stream ?? 'hls';

  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const browserLive = useBrowserLive(np ? null : video, channelId, kind, !np && Boolean(channel));
  const nativeLive = useNativeLive(np && channel ? np : null, channel ? channelId : null, kind);
  const ctl: ILiveController = np ? nativeLive : browserLive;

  // The tile, and where it is (again on resize).
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
  const dockRef = useCallback((el: HTMLElement | null) => setDockEl(el), []);
  const [dock, setDock] = useState<IDock | null>(null);
  const docked = Boolean(channelId) && !full;
  useLayoutEffect(() => {
    if (!docked || !dockEl) {
      setDock(null);
      return undefined;
    }
    const update = () => setDock(measure(dockEl));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(document.documentElement);
    ro.observe(dockEl);
    return () => ro.disconnect();
  }, [docked, dockEl]);

  // mpv: full window, or the tile's margins; the page goes see-through while it plays.
  const nativeOn = Boolean(np && channel && channelId && (full || dock));
  useEffect(() => {
    if (!np || !nativeOn) return undefined;
    void np.setDock?.(full || !dock ? null : dock.margins);
    document.documentElement.classList.add('native-video');
    return () => {
      document.documentElement.classList.remove('native-video');
      void np.setDock?.(null);
    };
  }, [np, nativeOn, full, dock]);

  const value: ILiveSession = {
    channelId,
    channel,
    channelsLoading: channels.loading,
    channelsError: channels.error ?? '',
    reloadChannels: () => void channels.reload(),
    ctl,
    dockRef,
  };

  const showVideo = !np && Boolean(channelId) && (full || dock);
  return (
    <Ctx.Provider value={value}>
      {np ? null : (
        <video
          ref={setVideo}
          playsInline
          style={full || !dock
            ? { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000', display: showVideo ? 'block' : 'none' }
            : { position: 'absolute', ...dock.stage, objectFit: 'cover', borderRadius: 12, background: '#000', display: showVideo ? 'block' : 'none' }}
        />
      )}
      {/* mpv docked: the page's background everywhere but the tile. */}
      {nativeOn && !full && dock ? (
        <div style={{ position: 'absolute', ...dock.stage, borderRadius: 12, boxShadow: '0 0 0 6000px var(--bg)', pointerEvents: 'none' }} />
      ) : null}
      {children}
    </Ctx.Provider>
  );
};
