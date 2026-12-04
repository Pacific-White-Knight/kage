import Svg, { Circle, Path, Rect } from 'react-native-svg';

/** The design's SVG icons (KageMobile.dc.html), drawn at the design's sizes by default. */
interface IIconProps {
  size?: number;
  color?: string;
}

export const HomeIcon = ({ size = 22, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round">
    <Path d="M4 10.5L12 4l8 6.5V20h-5.5v-6h-5v6H4z" />
  </Svg>
);

export const MoviesIcon = ({ size = 22, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Rect x={3} y={4} width={18} height={16} rx={2} />
    <Path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
  </Svg>
);

export const TvIcon = ({ size = 22, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Rect x={3} y={5} width={18} height={12} rx={2} />
    <Path d="M8 21h8M12 17v4" />
  </Svg>
);

/** Live TV: a dot with broadcast waves. */
export const LiveIcon = ({ size = 22, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Circle cx={12} cy={12} r={2} />
    <Path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 16.2a6 6 0 0 0 0-8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 19.1a10 10 0 0 0 0-14.2" />
  </Svg>
);

export const SearchIcon = ({ size = 22, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round">
    <Circle cx={11} cy={11} r={7} />
    <Path d="M20 20l-3.5-3.5" />
  </Svg>
);

export const DownloadIcon = ({ size = 22, color = '#F2F0EB', width = 2 }: IIconProps & { width?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </Svg>
);

export const BackIcon = ({ size = 20, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M15 5l-7 7 7 7" />
  </Svg>
);

/** ⋮ (Continue watching cards). */
export const KebabIcon = ({ size = 18, color = '#A8A6A0' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Circle cx={12} cy={5} r={1.7} />
    <Circle cx={12} cy={12} r={1.7} />
    <Circle cx={12} cy={19} r={1.7} />
  </Svg>
);

/** ⋯ (detail pages). */
export const MoreIcon = ({ size = 20, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Circle cx={5} cy={12} r={1.8} />
    <Circle cx={12} cy={12} r={1.8} />
    <Circle cx={19} cy={12} r={1.8} />
  </Svg>
);

export const SortIcon = ({ size = 15, color = '#85837D' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
  </Svg>
);

/** ▶ as a shape: the text glyph turns into an emoji on some Android fonts. */
export const PlayGlyph = ({ size = 14, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Path d="M6 3.8v16.4a1 1 0 0 0 1.5.86l13.2-8.2a1 1 0 0 0 0-1.72L7.5 2.94A1 1 0 0 0 6 3.8z" />
  </Svg>
);

export const CheckGlyph = ({ size = 14, color = '#3DD68C', width = 2.6 }: IIconProps & { width?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M5 12.5l4.5 4.5L19 7.5" />
  </Svg>
);

/** A film frame (sprocket edges) with a play triangle: the Trailer button. */
export const TrailerGlyph = ({ size = 20, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <Rect x={3} y={4} width={18} height={16} rx={2.5} />
    <Path d="M7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" />
    <Path d="M10.5 9.6v4.8l3.8-2.4z" fill={color} strokeWidth={1.2} />
  </Svg>
);

export const StarGlyph =({ size = 22, color = '#4A4943' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Path d="M12 2.6l2.9 6 6.5.8-4.8 4.5 1.2 6.5L12 17.2l-5.8 3.2 1.2-6.5-4.8-4.5 6.5-.8z" />
  </Svg>
);

/** The gold "on this tablet" mark: a filled circle with a down arrow. */
export const SavedMark = ({ size = 22, color = '#E8BC5A' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Circle cx={12} cy={12} r={10} fill={color} />
    <Path d="M12 7v8M8.5 11.5L12 15l3.5-3.5" stroke="#1A1200" strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

/** The red failed-download mark: a filled circle with "!". */
export const FailedMark = ({ size = 22 }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Circle cx={12} cy={12} r={10} fill="#FF6369" />
    <Path d="M12 7v6M12 16.5v.5" stroke="#1A1200" strokeWidth={2.2} strokeLinecap="round" />
  </Svg>
);

export const PauseGlyph = ({ size = 18, color = '#A8A6A0' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Rect x={6} y={5} width={4} height={14} rx={1} />
    <Rect x={14} y={5} width={4} height={14} rx={1} />
  </Svg>
);

/** The Downloads rows' ▶ (resume, play). */
export const ResumeGlyph = ({ size = 18, color = '#F2F0EB' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" />
  </Svg>
);

export const RetryIcon = ({ size = 14, color = '#E8BC5A' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </Svg>
);

export const CloseIcon = ({ size = 16, color = '#85837D' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round">
    <Path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

export const TrashIcon = ({ size = 18, color = '#85837D' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </Svg>
);

/** The offline banner's Wi-Fi with a slash. */
export const OfflineIcon = ({ size = 16, color = '#E8BC5A' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round">
    <Path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M3 3l18 18" />
  </Svg>
);

export const ChevronIcon = ({ size = 16, color = '#85837D' }: IIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M9 6l6 6-6 6" />
  </Svg>
);
