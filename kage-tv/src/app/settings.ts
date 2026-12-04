import { create } from 'zustand';

/** This device's preferences (localStorage). Screens read them; Settings changes them. */
export interface ISettings {
  /** Show OK / Back hints in the corner. */
  hints: boolean;
  /** Play the next episode when one ends. */
  autoplayNext: boolean;
  /** Subtitle language turned on when a title starts ('' = off). */
  subtitles: string;
  /** Browser playback: 'original' or a transcode height ('1080', '720'). */
  quality: 'original' | '1080' | '720';
}

const KEY = 'kage-tv.settings';
const DEFAULTS: ISettings = { hints: true, autoplayNext: true, subtitles: '', quality: 'original' };

const load = (): ISettings => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULTS; }
};

export const useSettings = create<ISettings & { set: (changes: Partial<ISettings>) => void }>((set, get) => ({
  ...load(),
  set: (changes) => {
    set(changes);
    const { set: _set, ...values } = { ...get() };
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* ignore */ }
  },
}));
