import { ReactNode } from 'react';

const Btn = ({
  title,
  danger,
  onClick,
  children,
}: {
  title: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    title={title}
    className={`flex h-full w-[52px] items-center justify-center text-text-2 ${danger ? 'hover:bg-[#C42B1C] hover:text-white' : 'hover:bg-surface-2 hover:text-text-1'}`}
    onClick={onClick}
  >
    {children}
  </button>
);

export const WindowControls = ({ floating = false }: { floating?: boolean }) => {
  const api = window.mediaNinja?.window;
  if (!api) return null;
  return (
    <div className={`mn-no-drag flex self-stretch ${floating ? 'fixed right-0 top-0 z-[80] h-16' : 'ml-1 border-l border-surface-2 pl-3'}`}>
      <Btn title="Minimise" onClick={() => { void api.minimize(); }}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>
      </Btn>
      <Btn title="Maximise" onClick={() => { void api.maximize(); }}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" /></svg>
      </Btn>
      <Btn title="Close" danger onClick={() => { void api.close(); }}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" /></svg>
      </Btn>
    </div>
  );
};
