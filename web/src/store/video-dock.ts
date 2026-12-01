import { create } from 'zustand';

/**
 * The video being played, and how: full screen (on /play/:fileId) or minimised to the dock while
 * the user looks around the app. The player lives in the app shell (Layout), not in the /play
 * route, so it keeps playing across pages; /play only opens it full screen.
 */
interface IVideoDockState {
  fileId: string | null;
  /** Where the first load starts (the ?start= of the link that opened it). */
  startSeconds: number;
  mode: 'full' | 'mini';
  /** /play/:fileId opened (or re-opened) the player full screen. */
  open: (fileId: string, startSeconds: number) => void;
  minimize: () => void;
  expand: () => void;
  close: () => void;
}

export const useVideoDock = create<IVideoDockState>()((set, get) => ({
  fileId: null,
  startSeconds: 0,
  mode: 'full',
  open: (fileId, startSeconds) => {
    // Back to full screen on the video already playing: keep its place.
    if (get().fileId === fileId) {
      set({ mode: 'full' });
      return;
    }
    set({ fileId, startSeconds, mode: 'full' });
  },
  minimize: () => set({ mode: 'mini' }),
  expand: () => set({ mode: 'full' }),
  close: () => set({ fileId: null, startSeconds: 0, mode: 'full' }),
}));
