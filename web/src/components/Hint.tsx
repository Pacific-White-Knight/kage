import {
  autoUpdate, flip, FloatingPortal, offset, Placement, shift, useDismiss, useFloating, useFocus, useHover,
  useInteractions, useRole, useTransitionStyles,
} from '@floating-ui/react';
import { ReactNode, useState } from 'react';

/** How long the pointer rests on a control before its hint shows; leaving hides it at once. */
const OPEN_DELAY_MS = 180;

/**
 * A hover hint for a button or any control, in place of the browser's slow `title` tooltip. Wrap
 * the control: `<Hint label="Mark watched"><button …/></Hint>`. It shows after a short rest or on
 * keyboard focus, flips and shifts to stay on screen, and hides on click, Escape or leave. Give the
 * control its own `aria-label`; the hint is for sighted pointer users. Don't also set `title`.
 */
export const Hint = ({
  label, children, placement = 'top', className = 'inline-flex',
}: {
  label: ReactNode;
  children: ReactNode;
  placement?: Placement;
  /** The wrapper's classes (it is a span); `inline-flex` keeps the control's own size. */
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const hover = useHover(context, { delay: { open: OPEN_DELAY_MS, close: 0 }, move: false });
  const focus = useFocus(context, { visibleOnly: true });
  const dismiss = useDismiss(context, { referencePress: true });
  const role = useRole(context, { role: 'tooltip' });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);
  const { isMounted, styles } = useTransitionStyles(context, {
    duration: { open: 120, close: 80 },
    initial: ({ side }) => ({
      opacity: 0,
      transform: side === 'top' ? 'translateY(3px)' : side === 'bottom' ? 'translateY(-3px)' : 'none',
    }),
  });

  return (
    <>
      <span ref={refs.setReference} className={className} {...getReferenceProps()}>
        {children}
      </span>
      {isMounted && label ? (
        <FloatingPortal>
          <div ref={refs.setFloating} style={floatingStyles} className="pointer-events-none z-[90]" {...getFloatingProps()}>
            <div
              style={styles}
              className="max-w-[260px] whitespace-nowrap rounded-md border border-line bg-surface-3 px-2.5 py-1.5 text-[13px] font-medium leading-tight text-text-1 shadow-[0_8px_24px_#00000099]"
            >
              {label}
            </div>
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
};
