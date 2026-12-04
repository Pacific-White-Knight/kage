/** Kage's loader (the web player's NinjaEqLoader): gold EQ bars inside a play triangle. */
const DELAYS = [0, 0.18, 0.36, 0.12, 0.3];

export const EqLoader = ({ size = 88 }: { size?: number }) => (
  <div
    aria-hidden
    style={{
      width: size,
      height: size,
      display: 'flex',
      alignItems: 'flex-end',
      gap: size * 0.06,
      padding: `0 ${size * 0.06}px 0 ${size * 0.14}px`,
      clipPath: 'polygon(14% 0, 96% 50%, 14% 100%)',
      flexShrink: 0,
    }}
  >
    {DELAYS.map((delay) => (
      <div key={delay} className="eq-bar" style={{ borderRadius: size * 0.02, animationDelay: `${-delay}s` }} />
    ))}
  </div>
);
