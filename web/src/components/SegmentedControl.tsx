import { ReactNode } from 'react';

export interface ISegment<T extends string> {
  value: T;
  label: ReactNode;
  /** Small mono count after the label. */
  count?: number | string;
  /** Tooltip / accessible name (needed for icon-only segments). */
  title?: string;
}

/** Pill switcher: All / Movies / TV, or icon-only view modes (posters / list). */
export const SegmentedControl = <T extends string>({
  options,
  value,
  onChange,
  iconOnly = false,
}: {
  options: Array<ISegment<T>>;
  value: T;
  onChange: (value: T) => void;
  iconOnly?: boolean;
}) => (
  <div className="flex gap-1 rounded-full border border-line bg-surface-1 p-[3px]" role="group">
    {options.map((option) => {
      const active = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          title={option.title}
          aria-label={iconOnly ? option.title : undefined}
          aria-pressed={active}
          onClick={() => onChange(option.value)}
          className={[
            'flex h-7 items-center rounded-full transition-colors duration-150',
            iconOnly ? 'w-[34px] justify-center text-[15px]' : 'gap-1.5 px-3 text-[13px]',
            active
              ? 'bg-surface-3 text-text-1'
              : iconOnly ? 'text-text-3 hover:text-text-1' : 'text-text-2 hover:text-text-1',
          ].join(' ')}
        >
          {option.label}
          {option.count !== undefined ? <span className="font-mono text-[11px] text-text-3">{option.count}</span> : null}
        </button>
      );
    })}
  </div>
);
