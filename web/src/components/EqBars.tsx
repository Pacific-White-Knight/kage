export const EqBars = ({ size = 14, playing }: { size?: number; playing: boolean }) => (
  <span
    className="inline-flex items-end"
    style={{ width: size, height: size, gap: Math.max(1, size * 0.12) }}
    aria-hidden
  >
    {[0, 0.3, 0.15].map((delay, index) => (
      <span
        key={index}
        className="flex-1 rounded-[1px] bg-accent"
        style={{
          height: '100%',
          transformOrigin: 'bottom',
          transform: playing ? undefined : 'scaleY(0.35)',
          animation: playing ? `mn-eq 0.8s ease-in-out ${-delay}s infinite` : 'none',
        }}
      />
    ))}
  </span>
);
