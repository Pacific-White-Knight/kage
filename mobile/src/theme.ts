/** Media Ninja palette (same tokens as web/tailwind.config.js). */
export const colors = {
  bg: '#0B0B0D',
  surface1: '#141417',
  surface2: '#1C1C21',
  surface3: '#26262D',
  line: '#2E2E36',
  text1: '#F2F0EB',
  text2: '#A8A6A0',
  text3: '#85837D',
  accent: '#E8BC5A',
  accentHover: '#F2D07F',
  onAccent: '#1A1200',
  danger: '#FF6369',
  success: '#3DD68C',
} as const;

export const space = {
  page: 16,
  gap: 12,
} as const;

/** Height of the mini player bar, so scrolling content can clear it. */
export const MINI_PLAYER_HEIGHT = 64;

/** Placeholder tones for albums without artwork (stable per title). */
const TONES = ['#2B2420', '#1F2A2E', '#2A2033', '#202B22', '#2E2622', '#232633'];
export const toneFor = (seed: string) => {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return TONES[Math.abs(hash) % TONES.length];
};
