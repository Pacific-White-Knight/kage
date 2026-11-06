export const Toggle = ({
  on,
  onToggle,
  title,
}: {
  on: boolean;
  onToggle: () => void;
  title?: string;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    title={title}
    className="relative h-[26px] w-11 shrink-0 rounded-[13px] transition-colors"
    style={{ background: on ? '#E8BC5A' : '#2E2E36' }}
    onClick={onToggle}
  >
    <span
      className="absolute top-[3px] h-5 w-5 rounded-full bg-text-1 transition-[left] duration-150 ease-out"
      style={{ left: on ? 21 : 3 }}
    />
  </button>
);
