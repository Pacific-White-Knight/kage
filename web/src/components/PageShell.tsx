import { ReactNode } from 'react';
import { useMusic } from '../store/music';

export const PageShell = ({
  children,
  className = '',
  flush = false,
}: {
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) => {
  const barOn = useMusic((s) => Boolean(s.queue[s.index]) && !s.ended && !s.barClosed);
  return (
    <main className={`px-10 ${flush ? 'pt-0' : 'pt-10'} ${barOn ? 'pb-36' : 'pb-10'} ${className}`}>{children}</main>
  );
};

export const PageTitle = ({ title, meta }: { title: string; meta?: string }) => (
  <div className="mb-8 flex flex-wrap items-end gap-x-6 gap-y-4">
    <div className="mr-auto flex items-baseline gap-3.5">
      <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">{title}</h1>
      {meta ? <span className="font-mono text-[13px] text-text-3">{meta}</span> : null}
    </div>
  </div>
);
