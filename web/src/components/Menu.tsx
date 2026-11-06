import { ReactNode, useRef } from 'react';
import { useDismiss } from '../lib/useDismiss';

export const Menu = ({
  open,
  onClose,
  children,
  className = 'relative',
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, onClose, ref);
  return <div ref={ref} className={className}>{children}</div>;
};
