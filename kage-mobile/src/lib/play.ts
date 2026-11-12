import { router } from 'expo-router';

export interface IPlayTarget {
  fileId: string;
  itemKind: 'movie' | 'episode';
  itemId: string;
  /** Seconds into the file. */
  start?: number;
}

/** Opens the full-screen player. */
export const playOpen = ({ fileId, itemKind, itemId, start = 0 }: IPlayTarget) => {
  router.push({ pathname: '/play', params: { fileId, itemKind, itemId, start: String(Math.floor(start)) } });
};
