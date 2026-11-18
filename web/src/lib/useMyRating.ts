import { useEffect, useState } from 'react';

/** The viewer's own 0-5 star rating of a title or episode, kept in this browser (`mn-rating:<key>`). */
export const useMyRating = (key?: string): [number, (stars: number) => void] => {
  const [stars, setStars] = useState(0);

  useEffect(() => {
    if (!key) {
      setStars(0);
      return;
    }
    try {
      const raw = localStorage.getItem(`mn-rating:${key}`);
      setStars(raw ? Number(raw) || 0 : 0);
    } catch {
      setStars(0);
    }
  }, [key]);

  const save = (next: number) => {
    setStars(next);
    if (!key) return;
    try {
      if (next) localStorage.setItem(`mn-rating:${key}`, String(next));
      else localStorage.removeItem(`mn-rating:${key}`);
    } catch {
      /* ignore */
    }
  };

  return [stars, save];
};
