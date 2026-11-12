import Svg, { Circle, Path, Rect, Text as SvgText } from 'react-native-svg';

import { colors } from '@/theme';

/** The design's icons (KageAmp.dc.html), 24×24 viewBox unless noted. */
export type IconName =
  | 'home' | 'library' | 'search' | 'download' | 'sliders' | 'back' | 'more' | 'play' | 'pause' | 'next' | 'prev'
  | 'shuffle' | 'repeat' | 'heart' | 'radio' | 'lyrics' | 'viz' | 'queue' | 'chevronDown' | 'close' | 'drag'
  | 'trash' | 'wifi' | 'cloudOff' | 'chevronRight' | 'retry' | 'downloaded' | 'failed'
  | 'plus' | 'check' | 'back15' | 'fwd30' | 'moon' | 'sort' | 'arrowUp';

interface IIconProps {
  name: IconName;
  size?: number;
  color?: string;
  /** Heart: filled when liked. */
  filled?: boolean;
  strokeWidth?: number;
}

export const Icon = ({ name, size = 24, color = colors.text1, filled = false, strokeWidth }: IIconProps) => {
  const stroke = { stroke: color, strokeWidth: strokeWidth ?? 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  const body = (() => {
    switch (name) {
      // Audiobook skips: a circular arrow with the seconds in it.
      case 'back15':
      case 'fwd30': {
        const forward = name === 'fwd30';
        return (
          <>
            <Path d={forward ? 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3' : 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3'} {...stroke} />
            <Path d={forward ? 'M20 3.5v4h-4' : 'M4 3.5v4h4'} {...stroke} />
            <SvgText x="12" y="15.2" fontSize="7.4" fontWeight="700" fill={color} textAnchor="middle">{forward ? '30' : '15'}</SvgText>
          </>
        );
      }
      case 'moon':
        return <Path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" {...stroke} />;
      case 'home':
        return <Path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" {...stroke} />;
      case 'library':
        return <Path d="M5 4v16M10 4v16M15 4.5l4.5 15" {...stroke} />;
      case 'search':
        return <><Circle cx="11" cy="11" r="7" {...stroke} /><Path d="M20 20l-3.5-3.5" {...stroke} /></>;
      case 'download':
        return <Path d="M12 4v11M7 10l5 5 5-5M5 20h14" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      case 'sliders':
        return <><Path d="M4 7h9M17 7h3M4 17h3M11 17h9" {...stroke} /><Circle cx="15" cy="7" r="2" {...stroke} /><Circle cx="9" cy="17" r="2" {...stroke} /></>;
      case 'back':
        return <Path d="M19 12H5M12 19l-7-7 7-7" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      case 'more':
        return <><Circle cx="12" cy="5" r="1.8" fill={color} /><Circle cx="12" cy="12" r="1.8" fill={color} /><Circle cx="12" cy="19" r="1.8" fill={color} /></>;
      case 'play':
        return <Path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" fill={color} />;
      case 'pause':
        return <><Rect x="6" y="5" width="4" height="14" rx="1" fill={color} /><Rect x="14" y="5" width="4" height="14" rx="1" fill={color} /></>;
      case 'next':
        return <Path d="M5 5l9 7-9 7zM16 5h3v14h-3z" fill={color} />;
      case 'prev':
        return <Path d="M19 5l-9 7 9 7zM5 5h3v14H5z" fill={color} />;
      case 'shuffle':
        return <Path d="M3 7h3.5c2 0 3.2 1 4.3 2.7l2.4 4.6c1.1 1.7 2.3 2.7 4.3 2.7H21M3 17h3.5c1.2 0 2.1-.4 2.9-1.1M21 7h-3.5c-1.2 0-2.1.4-2.9 1.1M18 4l3 3-3 3M18 14l3 3-3 3" {...stroke} />;
      case 'repeat':
        return <Path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" {...stroke} />;
      case 'heart':
        return <Path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" {...stroke} fill={filled ? color : 'none'} />;
      case 'radio':
        return <><Circle cx="12" cy="12" r="2" {...stroke} /><Path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19.1 4.9a10 10 0 0 1 0 14.2M4.9 19.1a10 10 0 0 1 0-14.2" {...stroke} /></>;
      case 'lyrics':
        return <><Path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" {...stroke} /><Path d="M8 9.5h8M8 12.5h5" {...stroke} /></>;
      case 'viz':
        return <Path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" {...stroke} strokeWidth={strokeWidth ?? 1.9} />;
      case 'queue':
        return <><Path d="M4 6h12M4 12h12M4 18h7" {...stroke} /><Path d="M16 15v6l5-3z" fill={color} /></>;
      case 'chevronDown':
        return <Path d="M6 9l6 6 6-6" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      case 'close':
        return <Path d="M6 6l12 12M18 6L6 18" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      case 'drag':
        return <Path d="M5 9h14M5 15h14" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      case 'trash':
        return <Path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" {...stroke} />;
      case 'wifi':
        return <><Path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0" {...stroke} /><Circle cx="12" cy="19.5" r="1" fill={color} /></>;
      case 'cloudOff':
        return <><Path d="M7 18h10.5a3.5 3.5 0 0 0 .7-6.93A6 6 0 0 0 8.2 7.6" {...stroke} /><Path d="M5.3 9.6A4.5 4.5 0 0 0 7 18" {...stroke} /><Path d="M3 3l18 18" {...stroke} /></>;
      case 'chevronRight':
        return <Path d="M9 5l7 7-7 7" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      case 'retry':
        return <Path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" {...stroke} strokeWidth={strokeWidth ?? 2.2} />;
      case 'downloaded':
        return <><Circle cx="12" cy="12" r="10" fill={colors.accent} /><Path d="M12 7v8M8.5 11.5L12 15l3.5-3.5" stroke={colors.onAccent} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" /></>;
      case 'failed':
        return <><Circle cx="12" cy="12" r="10" fill={colors.danger} /><Path d="M12 7v6M12 16.5v.5" stroke="#1A0000" strokeWidth={2.4} fill="none" strokeLinecap="round" /></>;
      case 'plus':
        return <Path d="M12 5v14M5 12h14" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      // Library sort button: down and up arrows side by side.
      case 'sort':
        return <Path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" {...stroke} strokeWidth={strokeWidth ?? 2} />;
      // Sort sheet: the current direction (rotated 180° for descending).
      case 'arrowUp':
        return <Path d="M12 19V5M6 11l6-6 6 6" {...stroke} strokeWidth={strokeWidth ?? 2.2} />;
      case 'check':
        return <Path d="M5 12.5l4.5 4.5L19 7.5" {...stroke} strokeWidth={strokeWidth ?? 3} />;
      default:
        return null;
    }
  })();
  return <Svg width={size} height={size} viewBox="0 0 24 24">{body}</Svg>;
};
