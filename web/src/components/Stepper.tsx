/** − value + (Settings: downloads and recordings at once). */
export const Stepper = ({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) => (
  <div className="flex items-center rounded-lg border border-line bg-bg">
    <button type="button" className="flex h-[38px] w-[38px] items-center justify-center text-lg text-text-2 hover:text-text-1" onClick={() => onChange(Math.max(min, value - 1))}>−</button>
    <span className="w-11 text-center font-mono text-[15px]">{value}</span>
    <button type="button" className="flex h-[38px] w-[38px] items-center justify-center text-lg text-text-2 hover:text-text-1" onClick={() => onChange(Math.min(max, value + 1))}>+</button>
  </div>
);
