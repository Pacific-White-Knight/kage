import { create } from 'zustand';
import { IAlbumCard, ITrack } from '../types';

export type AudioQuality = 'original' | 128 | 192 | 256 | 320;

interface IQueueItem {
  track: ITrack;
  album: IAlbumCard;
}

interface IMusicState {
  queue: IQueueItem[];
  index: number;
  playing: boolean;
  quality: AudioQuality;
  playAlbum: (album: IAlbumCard, startIndex?: number) => void;
  playTrack: (album: IAlbumCard, track: ITrack) => void;
  next: () => void;
  prev: () => void;
  setPlaying: (playing: boolean) => void;
  setQuality: (quality: AudioQuality) => void;
  current: () => IQueueItem | null;
}

const qualityKey = 'mn-audio-quality';

const qualityLoad = (): AudioQuality => {
  const raw = localStorage.getItem(qualityKey);
  if (raw === 'original' || raw === '128' || raw === '192' || raw === '256' || raw === '320') {
    return raw === 'original' ? 'original' : Number(raw) as AudioQuality;
  }
  return 'original';
};

export const useMusic = create<IMusicState>((set, get) => ({
  queue: [],
  index: 0,
  playing: false,
  quality: qualityLoad(),
  playAlbum: (album, startIndex = 0) => {
    const tracks = album.tracks || [];
    set({
      queue: tracks.map((track) => ({ track, album })),
      index: startIndex,
      playing: true,
    });
  },
  playTrack: (album, track) => {
    const tracks = album.tracks || [track];
    const index = Math.max(0, tracks.findIndex((row) => row.id === track.id));
    set({
      queue: tracks.map((row) => ({ track: row, album })),
      index,
      playing: true,
    });
  },
  next: () => {
    const { queue, index } = get();
    if (index + 1 < queue.length) set({ index: index + 1, playing: true });
  },
  prev: () => {
    const { index } = get();
    if (index > 0) set({ index: index - 1, playing: true });
  },
  setPlaying: (playing) => set({ playing }),
  setQuality: (quality) => {
    localStorage.setItem(qualityKey, String(quality));
    set({ quality });
  },
  current: () => {
    const { queue, index } = get();
    return queue[index] || null;
  },
}));
