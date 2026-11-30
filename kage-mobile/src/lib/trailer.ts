import { router } from 'expo-router';

/** Opens the full-screen trailer player (`/trailer`) for a YouTube trailer id. */
export const trailerOpen = (key: string | null | undefined, title?: string) => {
  if (key) router.push({ pathname: '/trailer', params: { key, title: title ?? '' } });
};
