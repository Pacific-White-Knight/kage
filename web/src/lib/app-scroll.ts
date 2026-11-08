/**
 * The app scrolls inside a container under the header (`[data-app-scroll]`), not the window, so
 * the scrollbar starts below the header. Use these instead of window.scrollTo.
 */
export const appScrollEl = () => document.querySelector<HTMLElement>('[data-app-scroll]');

export const appScrollTop = () => {
  const el = appScrollEl();
  if (el) el.scrollTo({ top: 0 });
  else window.scrollTo(0, 0);
};
