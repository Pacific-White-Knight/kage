/** The design's icons (24-unit viewBox), sized per use. */
type P = { size?: number };

const S = ({ size = 24, children, fill = false, width = 1.8 }: { size?: number; children: React.ReactNode; fill?: boolean; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

export const PlayIcon = ({ size }: P) => <S size={size} fill><path d="M7 4.5v15l12-7.5z" /></S>;
export const PauseIcon = ({ size }: P) => <S size={size} fill><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></S>;
export const Back10Icon = ({ size }: P) => <S size={size}><path d="M5 5h11a3 3 0 0 1 3 3v2a3 3 0 0 1-3 3h-1" /><path d="M7.5 2.5L5 5l2.5 2.5" /></S>;
export const Fwd30Icon = ({ size }: P) => <S size={size}><path d="M19 5H8a3 3 0 0 0-3 3v2a3 3 0 0 0 3 3h1" /><path d="M16.5 2.5L19 5l-2.5 2.5" /></S>;
export const LiveEdgeIcon = ({ size }: P) => <S size={size}><path d="M5 5l7 7-7 7M13 5l7 7-7 7" /></S>;
export const GuideIcon = ({ size }: P) => <S size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14.5h18M9 9v11" /></S>;
export const CcIcon = ({ size }: P) => <S size={size}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" /></S>;
export const ShuffleIcon = ({ size }: P) => <S size={size} width={2}><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></S>;
export const RepeatIcon = ({ size }: P) => <S size={size}><path d="M17 2l4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></S>;
export const PrevIcon = ({ size }: P) => <S size={size} fill><rect x="5" y="5" width="2.4" height="14" rx="1" /><path d="M19 5.5v13L9 12z" /></S>;
export const NextIcon = ({ size }: P) => <S size={size} fill><rect x="16.6" y="5" width="2.4" height="14" rx="1" /><path d="M5 5.5v13L15 12z" /></S>;
export const HeartIcon = ({ size, filled }: P & { filled?: boolean }) => (
  <svg width={size ?? 24} height={size ?? 24} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z" /></svg>
);
/** A film frame (sprocket edges) with a play triangle: Trailer. */
export const TrailerIcon = ({ size }: P) => (
  <S size={size}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" />
    <path d="M10.5 9.6v4.8l3.8-2.4z" fill="currentColor" strokeWidth={1.2} />
  </S>
);
export const CheckIcon = ({ size }: P) => <S size={size} width={2.4}><path d="M5 12.5l4.5 4.5L19 7" /></S>;
export const PlusIcon = ({ size }: P) => <S size={size} width={2.2}><path d="M12 5v14M5 12h14" /></S>;
export const SearchIcon = ({ size }: P) => <S size={size} width={2}><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></S>;
export const DeleteKeyIcon = ({ size }: P) => <S size={size}><path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1zM16 9l-5 6M11 9l5 6" /></S>;
export const GearIcon = ({ size }: P) => (
  <S size={size}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></S>
);
export const EqIcon = ({ size }: P) => <S size={size} fill><rect x="4" y="9" width="3" height="10" rx="1" /><rect x="10.5" y="5" width="3" height="14" rx="1" /><rect x="17" y="11" width="3" height="8" rx="1" /></S>;
