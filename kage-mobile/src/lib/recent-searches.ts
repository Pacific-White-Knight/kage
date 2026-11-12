import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';

const KEY = 'kage.recentSearches.v1';
const MAX = 6;

/** The last few searches on this device, newest first. */
export const useRecentSearches = () => {
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync(KEY)
      .then((raw) => {
        const list = raw ? JSON.parse(raw) : [];
        if (!cancelled && Array.isArray(list)) setRecent(list.filter((item): item is string => typeof item === 'string').slice(0, MAX));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const remember = (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    const next = [q, ...recent.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, MAX);
    setRecent(next);
    void SecureStore.setItemAsync(KEY, JSON.stringify(next)).catch(() => {});
  };

  return { recent, remember };
};
