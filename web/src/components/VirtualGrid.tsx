import { Fragment, memo, ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

interface IVirtualGridProps<T> {
  items: readonly T[];
  itemKey: (item: T) => string | number;
  renderItem: (item: T, index: number) => ReactNode;
  /** Narrowest column, like CSS `repeat(auto-fill, minmax(<min>px, 1fr))`. Omit for a one-column list. */
  minColumnWidth?: number;
  columnGap?: number;
  rowGap?: number;
  /** Row height (without the gap) for a column width; used until a row has been measured. */
  estimateRowHeight: (columnWidth: number) => number;
  /** Rows rendered beyond the visible ones, above and below. */
  overscan?: number;
  className?: string;
}

/**
 * A grid (or list) that only puts the rows near the viewport in the page, so a library of
 * thousands of posters scrolls as smoothly as one of fifty. Scrolls with the app's
 * `[data-app-scroll]` container and lays columns out exactly like CSS auto-fill.
 */
export const VirtualGrid = <T,>({
  items,
  itemKey,
  renderItem,
  minColumnWidth,
  columnGap = 0,
  rowGap = 0,
  estimateRowHeight,
  overscan = 3,
  className = '',
}: IVirtualGridProps<T>) => {
  const ref = useRef<HTMLDivElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  /** Where the grid starts inside the scrolled content (toolbars and headings above it). */
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    const scrollEl = el?.closest<HTMLElement>('[data-app-scroll]');
    if (!el || !scrollEl) return undefined;
    setScroller(scrollEl);
    const sync = () => {
      setWidth(el.clientWidth);
      setOffset(Math.round(el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop));
    };
    sync();
    // Anything above the grid changing height (a toolbar wrapping, a banner) moves it.
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    if (el.parentElement) observer.observe(el.parentElement);
    if (scrollEl.firstElementChild) observer.observe(scrollEl.firstElementChild);
    return () => observer.disconnect();
  }, []);

  const cols = minColumnWidth && width
    ? Math.max(1, Math.floor((width + columnGap) / (minColumnWidth + columnGap)))
    : 1;
  const columnWidth = width ? (width - columnGap * (cols - 1)) / cols : minColumnWidth || 0;

  const virtualizer = useVirtualizer({
    count: Math.ceil(items.length / cols),
    getScrollElement: () => scroller,
    estimateSize: () => estimateRowHeight(columnWidth),
    gap: rowGap,
    overscan,
    scrollMargin: offset,
  });

  // Rows hold different items (and heights) once the column count or width changes.
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [virtualizer, cols, columnWidth]);

  return (
    <div ref={ref} className={className} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((row) => (
        <GridRow
          key={row.key}
          index={row.index}
          top={row.start - offset}
          measure={virtualizer.measureElement}
          cols={cols}
          columnGap={columnGap}
          items={items}
          itemKey={itemKey}
          renderItem={renderItem}
        />
      ))}
    </div>
  );
};

interface IGridRowProps<T> {
  index: number;
  top: number;
  measure: (node: Element | null) => void;
  cols: number;
  columnGap: number;
  items: readonly T[];
  itemKey: (item: T) => string | number;
  renderItem: (item: T, index: number) => ReactNode;
}

// Memoised: rows that stay on screen don't re-render while new ones scroll in.
// Positioned with `top`, not `transform`, so cards keep their hover z-index and menus their
// full-screen click-away layer (a transform would trap both inside the row).
const GridRow = memo(function GridRow<T>({ index, top, measure, cols, columnGap, items, itemKey, renderItem }: IGridRowProps<T>) {
  const from = index * cols;
  return (
    <div
      ref={measure}
      data-index={index}
      style={{
        position: 'absolute',
        top,
        left: 0,
        right: 0,
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        columnGap,
      }}
    >
      {items.slice(from, from + cols).map((item, i) => (
        <Fragment key={itemKey(item)}>{renderItem(item, from + i)}</Fragment>
      ))}
    </div>
  );
}) as <T>(props: IGridRowProps<T>) => JSX.Element;
