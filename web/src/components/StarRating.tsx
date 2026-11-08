import { MouseEvent } from 'react';

export const StarRating = ({
  value,
  onChange,
  size = 'md',
}: {
  value: number;
  onChange: (stars: number) => void;
  size?: 'sm' | 'md';
}) => {
  const stop = (event: MouseEvent) => event.stopPropagation();
  return (
    <div className="flex items-center" onClick={stop}>
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            title={`${n} star${n > 1 ? 's' : ''}`}
            className={`px-0.5 leading-none hover:text-accent-hover ${size === 'sm' ? 'text-[13px]' : 'text-lg'}`}
            style={{ color: n <= value ? '#E8BC5A' : '#4A4943' }}
            onClick={() => onChange(value === n ? 0 : n)}
          >
            ★
          </button>
        ))}
      </div>
    </div>
  );
};
