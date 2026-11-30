import { useSyncExternalStore } from 'react';

/** "Hide soundtrack suggestions" (movie pages' ⋯ menu; Settings > Metadata sources): per device. */
const KEY = 'mn-soundtrack-suggestions-off';
const listeners = new Set<() => void>();

const read = () => {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
};

export const soundtrackSuggestionsSet = (on: boolean) => {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, '1');
  } catch { /* private mode: this page only */ }
  listeners.forEach((fn) => fn());
};

/** Whether movie pages suggest soundtracks the music library doesn't have. */
export const useSoundtrackSuggestions = () => useSyncExternalStore(
  (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  () => !read(),
);
