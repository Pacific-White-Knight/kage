import Svg, { Circle, Path, Rect } from 'react-native-svg';

/** The player's icons (KageMobile.dc.html player, and the desktop post-play screen). */
const INK = '#F2F0EB';

const line = { fill: 'none', stroke: INK, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const BackIcon = ({ size = 22 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24"><Path d="M15 5l-7 7 7 7" {...line} strokeWidth={2} /></Svg>
);

export const Back10Icon = ({ size = 28 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M5 5h11a3 3 0 0 1 3 3v2a3 3 0 0 1-3 3h-1" {...line} strokeWidth={1.8} />
    <Path d="M7.5 2.5L5 5l2.5 2.5" {...line} strokeWidth={1.8} />
  </Svg>
);

export const Fwd30Icon = ({ size = 28 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M19 5H8a3 3 0 0 0-3 3v2a3 3 0 0 0 3 3h1" {...line} strokeWidth={1.8} />
    <Path d="M16.5 2.5L19 5l-2.5 2.5" {...line} strokeWidth={1.8} />
  </Svg>
);

export const PauseIcon = ({ color = '#0B0B0D', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Rect x={6} y={5} width={4} height={14} rx={1} fill={color} />
    <Rect x={14} y={5} width={4} height={14} rx={1} fill={color} />
  </Svg>
);

export const PlayIcon = ({ color = '#0B0B0D', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" fill={color} />
  </Svg>
);

export const SkipIcon = ({ color = '#0B0B0D', size = 16 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24"><Path d="M5 5l9 7-9 7zM16 5h3v14h-3z" fill={color} /></Svg>
);

export const EpisodesIcon = () => (
  <Svg width={22} height={22} viewBox="0 0 24 24">
    <Rect x={3} y={5} width={14} height={10} rx={2} {...line} strokeWidth={1.8} />
    <Path d="M7 19h14M21 9v10" {...line} strokeWidth={1.8} />
  </Svg>
);

/** Audio & subtitles: a caption box (the design's variant, 24px). */
export const TracksIcon = () => (
  <Svg width={24} height={24} viewBox="0 0 24 24">
    <Rect x={3} y={5} width={18} height={14} rx={3} {...line} strokeWidth={1.8} />
    <Path d="M7 11h3M13 11h4M7 15h6M15 15h2" {...line} strokeWidth={1.8} />
  </Svg>
);

export const SettingsIcon = () => (
  <Svg width={24} height={24} viewBox="0 0 24 24">
    <Path d="M4 7h10M18 7h2M4 17h2M10 17h10" {...line} strokeWidth={1.8} />
    <Circle cx={16} cy={7} r={2} {...line} strokeWidth={1.8} />
    <Circle cx={8} cy={17} r={2} {...line} strokeWidth={1.8} />
  </Svg>
);

export const LockIcon = ({ size = 22, color = INK, width = 1.8 }: { size?: number; color?: string; width?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Rect x={5} y={11} width={14} height={10} rx={2} {...line} stroke={color} strokeWidth={width} />
    <Path d="M8 11V7a4 4 0 0 1 8 0v4" {...line} stroke={color} strokeWidth={width} />
  </Svg>
);

export const ReplayIcon = () => (
  <Svg width={18} height={18} viewBox="0 0 24 24">
    <Path d="M4 12a8 8 0 1 0 2.5-5.8" {...line} strokeWidth={1.8} />
    <Path d="M4 4v4h4" {...line} strokeWidth={1.8} />
  </Svg>
);
