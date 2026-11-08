import { MouseEvent } from 'react';

export const TickBox = ({
  on,
  partial = false,
  title,
  onClick,
}: {
  on: boolean;
  partial?: boolean;
  title?: string;
  onClick: (event: MouseEvent) => void;
}) => (
  <span
    role="checkbox"
    aria-checked={on ? true : partial ? 'mixed' : false}
    title={title}
    className="flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[4px]"
    style={{
      boxSizing: 'border-box',
      border: `1.5px solid ${on || partial ? '#E8BC5A' : '#4A4A54'}`,
      background: on || partial ? '#E8BC5A' : 'transparent',
    }}
    onClick={onClick}
  >
    {on ? (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#1A1200" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    ) : partial ? (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#1A1200" strokeWidth="3.4" strokeLinecap="round" aria-hidden>
        <path d="M6 12h12" />
      </svg>
    ) : null}
  </span>
);
