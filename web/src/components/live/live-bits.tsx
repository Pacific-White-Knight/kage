import { useState } from 'react';
import { ILiveTvChannel } from '../../types';

/** Icons of the Live page (stroke 1.8–2, currentColor). */
export const PlayIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 2 }}><path d="M7 4.5v15l12-7.5z" /></svg>
);
export const PauseIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
);
export const CaptionsIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" /></svg>
);
export const SpeakerIcon = ({ muted, size = 20 }: { muted: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor" />
    {muted ? <path d="M17 9l5 6M22 9l-5 6" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7" />}
  </svg>
);
/** The hero's speaker: a cross when muted, one wave up to half volume, two above. */
export const VolumeIcon = ({ muted, volume, size = 20 }: { muted: boolean; volume: number; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor" />
    <path d={muted ? 'M16 9l5 6M21 9l-5 6' : volume > 0.5 ? 'M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12' : 'M16 8.5a5 5 0 0 1 0 7'} />
  </svg>
);
/** Larger player (arrows out) / smaller player (arrows in). */
export const PlayerSizeIcon = ({ big, size = 20 }: { big: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d={big ? 'M17 9.5h-3v3M7 14.5h3v-3' : 'M14 9.5h3v3M10 14.5H7v-3'} />
  </svg>
);
export const FullscreenIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
);
export const ChevronIcon = ({ up, size = 18 }: { up: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg>
);
export const BackIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
);
export const GuideIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" /></svg>
);
export const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#85837D" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
);
/** Back 10 s / forward 30 s: a curved arrow with the seconds in it. */
export const SkipIcon = ({ back, seconds, size = 20 }: { back: boolean; seconds: number; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={back ? 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3' : 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3'} />
    <path d={back ? 'M6.5 3v4h4' : 'M17.5 3v4h-4'} />
    <text x="12" y="15.2" textAnchor="middle" fontSize="7.5" fontWeight="600" fill="currentColor" stroke="none" fontFamily="inherit">{seconds}</text>
  </svg>
);
export const CloseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
);

/** "−1:20": how far behind live. */
export const behindLabel = (seconds: number) => `−${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** LIVE (gold) / PAUSED badge, or how far behind live a rewound picture is. */
export const LiveBadge = ({ paused, onClick, big, behind = 0 }: { paused: boolean; onClick?: () => void; big?: boolean; behind?: number }) => (
  <span
    role={onClick ? 'button' : undefined}
    title={onClick && (paused || behind) ? 'Back to live' : undefined}
    onClick={onClick}
    className={`flex shrink-0 items-center gap-1.5 rounded px-2 font-mono text-[11px] font-medium tracking-[0.06em] ${big ? 'h-6' : 'h-[22px]'} ${onClick ? 'cursor-pointer' : ''}`}
    style={{ background: paused || behind ? '#ffffff26' : '#E8BC5A', color: paused || behind ? '#D6D3CC' : '#1A1200' }}
  >
    <span className="h-1.5 w-1.5 rounded-full bg-current" />
    {paused ? 'PAUSED' : behind ? behindLabel(behind) : 'LIVE'}
  </span>
);

/**
 * The channel's logo (cropped by the server) on a tile: dark, or light for a dark logo. Without a
 * logo, the channel's initials.
 */
export const ChannelLogo = ({ channel, size }: { channel: ILiveTvChannel; size: 'row' | 'hero' | 'tile' | 'chip' }) => {
  const [broken, setBroken] = useState(false);
  const hero = size === 'hero';
  const box = hero ? 'h-12 w-20 rounded-md px-1.5 py-1' : size === 'tile' ? 'h-8 w-16 rounded-[5px] px-[3px] py-0.5' : size === 'chip' ? 'h-7 w-14 rounded-[5px] px-[3px] py-0.5' : 'h-11 w-[88px] rounded-md px-1 py-[3px]';
  const shown = Boolean(channel.logo) && !broken;
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden outline outline-1 -outline-offset-1 outline-white/[0.06] ${box}`}
      style={{ background: shown && channel.logoDark ? '#D6D3CC' : '#1C1C21' }}
    >
      {shown ? (
        <img src={channel.logo ?? undefined} alt={channel.name} loading="lazy" className="h-full w-full object-contain" onError={() => setBroken(true)} />
      ) : (
        <span className={`font-display font-bold tracking-[0.02em] text-text-2 ${hero ? 'text-sm' : size === 'tile' || size === 'chip' ? 'text-[10px]' : 'text-xs'}`}>
          {channel.name.split(/\s+/).map((word) => word[0]).join('').slice(0, 4).toUpperCase()}
        </span>
      )}
    </div>
  );
};

export const FilterChip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] ${on ? 'bg-text-1 text-bg' : 'bg-surface-1 text-[#D6D3CC] hover:bg-surface-3 hover:text-text-1'}`}
    onClick={onClick}
  >
    {children}
  </button>
);
