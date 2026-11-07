export const PlayerSwitch = ({
  on,
  label,
  sub,
  onToggle,
}: {
  on: boolean;
  label: string;
  sub?: string;
  onToggle: () => void;
}) => (
  <button type="button" className="flex w-full items-center gap-3 text-left" onClick={onToggle}>
    {sub ? (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm">{label}</span>
        <span className="font-mono text-[11px] text-text-3">{sub}</span>
      </span>
    ) : (
      <span className="text-[13px] text-text-2">{label}</span>
    )}
    <span
      className="relative ml-auto h-5 w-9 shrink-0 rounded-[10px] transition-colors duration-150"
      style={{ background: on ? '#E8BC5A' : '#3A3A42' }}
    >
      <span
        className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#F2F0EB] transition-transform duration-150"
        style={{ transform: on ? 'translateX(16px)' : 'translateX(0)' }}
      />
    </span>
  </button>
);
