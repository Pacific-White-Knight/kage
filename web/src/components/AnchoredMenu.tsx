import { ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;
const EDGE = 8;

/**
 * A menu panel opened from a button (e.g. a card's ⋮), drawn on document.body so no scrolling or
 * clipped parent cuts it off. It opens below the button with the right edges lined up, moves right
 * when that would leave the window, opens above the button when there's no room below, and always
 * stays inside the window. Clicking outside, Escape, scrolling or resizing the window closes it.
 */
export const AnchoredMenu = ({
  anchor,
  onClose,
  width = 220,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  width?: number;
  children: ReactNode;
}) => {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Runs after every render (the menu's contents can change its height); setPos only when it moved.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect();
    const el = panel.current;
    if (!box || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = box.right - w;
    if (left < EDGE) left = box.left;
    left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
    let top = box.bottom + GAP;
    if (top + h > vh - EDGE) {
      const above = box.top - GAP - h;
      top = above >= EDGE ? above : Math.max(EDGE, vh - h - EDGE);
    }
    setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onScroll = (event: Event) => {
      if (panel.current?.contains(event.target as Node)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  return createPortal(
    <>
      <div
        className="mn-no-drag fixed inset-0 z-[60]"
        onClick={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        ref={panel}
        role="menu"
        className="mn-no-drag fixed z-[61] overflow-y-auto rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]"
        style={{
          left: pos?.left ?? 0,
          top: pos?.top ?? 0,
          width,
          maxHeight: `calc(100vh - ${EDGE * 2}px)`,
          visibility: pos ? 'visible' : 'hidden',
        }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
};
